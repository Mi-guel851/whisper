const test = require("node:test"),
  assert = require("node:assert/strict");
const host = require("./helpers/local-first-host.cjs");
const A = "11111111-1111-4111-a111-111111111111",
  B = "22222222-2222-4222-a222-222222222222",
  C = "33333333-3333-4333-a333-333333333333";
test("delivery retries preserve stable identities, uploads and server charging authority", async (t) => {
  const h = host();
  try {
    const account = h.load("lib/localFirst/account.ts");
    require.cache[require.resolve("../lib/localFirst/account.ts")] = {
      exports: account,
    };
    account.setLocalAccount(A);
    h.setOnline(true);
    let messages = new Map(),
      failTextOnce = false,
      missingClientColumn = false,
      uploads = 0,
      charges = 0,
      photoLost = false,
      voiceLost = false,
      rpcs = 0,
      discarded = 0;
    const assets = new Map();
    let published = [];
    const api = {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: A }, access_token: "token" } },
        }),
      },
      from: () => {
        let filters = {};
        return {
          select() {
            return this;
          },
          eq(k, v) {
            filters[k] = v;
            return this;
          },
          maybeSingle: async () => ({
            data:
              [...messages.values()].find((row) =>
                Object.entries(filters).every(([k, v]) => row[k] === v)
              ) ?? null,
            error: null,
          }),
          insert(row) {
            return {
              select() {
                return this;
              },
              single: async () => {
                if (missingClientColumn && row.client_id)
                  return {
                    data: null,
                    error: { code: "42703", message: "client_id missing" },
                  };
                if (messages.has(row.id))
                  return {
                    data: null,
                    error: { code: "23505", message: "duplicate key" },
                  };
                const value = { ...row, created_at: "2026-11-29T12:00:00Z" };
                messages.set(row.id, value);
                if (failTextOnce) {
                  failTextOnce = false;
                  return {
                    data: null,
                    error: { message: "Network request failed" },
                  };
                }
                return { data: value, error: null };
              },
            };
          },
        };
      },
      storage: {
        from: () => ({
          upload: async (path) => {
            if (assets.has(path))
              return { error: { message: "Object already exists 409" } };
            assets.set(path, true);
            uploads++;
            return { error: null };
          },
          remove: async () => {
            throw Error(
              "A stable queued upload must not be deleted on uncertain acknowledgement"
            );
          },
        }),
      },
      rpc: async (name, input) => {
        rpcs++;
        if (name === "send_chat_photo") {
          const old = [...messages.values()].find(
            (row) => row.client_id === input.p_client_id
          );
          if (old)
            return { data: { success: true, message: old }, error: null };
          const value = {
            id: "photo-server",
            client_id: input.p_client_id,
            conversation_id: C,
            sender_id: A,
            image_path: input.p_asset_url,
            is_view_once: true,
          };
          messages.set(value.id, value);
          charges++;
          if (photoLost) {
            photoLost = false;
            return { data: null, error: { message: "Network request failed" } };
          }
          return { data: { success: true, message: value }, error: null };
        }
        if (name === "send_voice_note") {
          const old = [...messages.values()].find(
            (row) => row.audio_path === input.storage_path
          );
          if (old)
            return { data: null, error: { message: "Invalid audio path" } };
          const value = {
            id: "voice-server",
            conversation_id: C,
            sender_id: A,
            audio_path: input.storage_path,
            is_view_once: false,
          };
          messages.set(value.id, value);
          if (voiceLost) {
            voiceLost = false;
            return { data: null, error: { message: "Network request failed" } };
          }
          return { data: value, error: null };
        }
        return { data: null, error: null };
      },
    };
    h.mocks["./supabase"] = {
      supabase: api,
      authRequest: async (_name, fn) => fn(),
    };
    h.mocks["@react-native-async-storage/async-storage"] = {
      default: { getItem: async () => null },
    };
    h.mocks["./errors"] = { safeErrorMessage: (e, f) => e?.message ?? f };
    h.mocks["./offlineCache"] = {
      cached: async () => ({ data: null }),
      readCache: async () => null,
      writeCache: async () => {},
      dropCachePrefix: async () => {},
    };
    h.mocks["./authTimeout"] = { withAuthTimeout: async (_name, fn) => fn() };
    h.mocks["./inboxLive"] = {
      publishCommittedMessage: (_owner, row) => published.push(row),
    };
    h.mocks["./messageReceipts"] = { acknowledgeMessages: async () => true };
    h.mocks["./uploads"] = {
      CLOUDINARY_FOLDERS: { viewOnce: "view-once" },
      prepareImage: async (image) => image,
      uploadImage: async () => {
        uploads++;
        return { url: "https://example.test/asset.jpg" };
      },
      discardUpload: async () => {
        discarded++;
      },
    };
    h.mocks["./photoEdit"] = {
      QUALITY_PROFILES: {
        standard: { maxWidth: 1280, compress: 0.65 },
        hd: { maxWidth: 2048, compress: 0.88 },
      },
    };
    h.mocks["./net"] = {
      ...h.network,
      withReachability: (fn) => fn(),
      reportReachable() {},
    };
    const dms = h.load("lib/dms.ts");
    await t.test(
      "a lost text response retries the same server primary key even without client_id support",
      async () => {
        messages.clear();
        missingClientColumn = true;
        failTextOnce = true;
        const input = {
          conversationId: C,
          senderId: A,
          content: "Durable text",
          clientId: "stable-client-entry",
        };
        assert.equal((await dms.sendMessage(input)).ok, false);
        const second = await dms.sendMessage(input);
        assert.equal(second.ok, true);
        assert.equal(messages.size, 1);
        assert.equal(published.length, 1);
        missingClientColumn = false;
      }
    );
    await t.test(
      "a photo retries its persisted asset and client id without reuploading or double charging",
      async () => {
        messages.clear();
        uploads = 0;
        charges = 0;
        photoLost = true;
        let uploadedAsset;
        const input = {
          conversationId: C,
          senderId: A,
          image: { uri: "file:///photo.jpg" },
          accessToken: "token",
          clientId: "photo-client",
          onUploaded: async (asset) => {
            uploadedAsset = asset;
          },
        };
        assert.equal((await dms.sendPhotoMessage(input)).ok, false);
        assert.equal(discarded, 0);
        const retry = await dms.sendPhotoMessage({ ...input, uploadedAsset });
        assert.equal(retry.ok, true);
        assert.equal(uploads, 1);
        assert.equal(charges, 1);
        assert.equal(messages.size, 1);
      }
    );
    await t.test(
      "a normal voice note reconciles by stable storage path after an uncertain RPC response",
      async () => {
        messages.clear();
        uploads = 0;
        rpcs = 0;
        voiceLost = true;
        const input = {
          conversationId: C,
          senderId: A,
          storagePath: `${C}/stable.m4a`,
          recording: {
            uri: "file:///record.m4a",
            blob: new Uint8Array([1, 2, 3]),
            durationMs: 1000,
            waveform: [20],
            mimeType: "audio/mp4",
            extension: "m4a",
            viewOnce: false,
          },
        };
        assert.equal((await dms.sendVoiceNote(input)).ok, false);
        const retry = await dms.sendVoiceNote(input);
        assert.equal(retry.ok, true);
        assert.equal(uploads, 1);
        assert.equal(rpcs, 1);
        assert.equal(messages.size, 1);
      }
    );
    await t.test(
      "an uncertain consumed view-once recording cannot repeat its paid commit",
      async () => {
        messages.clear();
        rpcs = 0;
        voiceLost = true;
        let attempted = false;
        const input = {
          conversationId: C,
          senderId: A,
          storagePath: `${C}/once.m4a`,
          recording: {
            uri: "file:///once.m4a",
            blob: new Uint8Array([1, 2, 3]),
            durationMs: 1000,
            waveform: [20],
            mimeType: "audio/mp4",
            extension: "m4a",
            viewOnce: true,
          },
          beforeCommit: async () => {
            if (attempted) throw Error("Delivery confirmation is pending");
            attempted = true;
          },
          onDefinitiveRefusal: async () => {
            attempted = false;
          },
        };
        assert.equal((await dms.sendVoiceNote(input)).ok, false);
        assert.equal(attempted, true);
        assert.equal(rpcs, 1);
        const sent = messages.get("voice-server");
        messages.set("voice-server", {
          ...sent,
          is_view_once: true,
          audio_path: null,
          audio_viewed_at: "2026-11-29T12:01:00Z",
        });
        const retry = await dms.sendVoiceNote(input);
        assert.equal(retry.ok, false);
        assert.equal(
          rpcs,
          1,
          "a lost acknowledgement and consumed path must not create a second debit"
        );
        assert.match(retry.error, /confirmation/i);
      }
    );
    await t.test(
      "an account switch prevents the previous account from starting a paid send",
      async () => {
        account.setLocalAccount(B);
        await assert.rejects(
          dms.sendPhotoMessage({
            conversationId: C,
            senderId: A,
            image: { uri: "file:///photo.jpg" },
            accessToken: "old-token",
          }),
          /account/
        );
      }
    );
  } finally {
    await h.close();
  }
});
