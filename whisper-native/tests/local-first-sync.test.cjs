const test = require("node:test"),
  assert = require("node:assert/strict");
const host = require("./helpers/local-first-host.cjs");
const A = "11111111-1111-4111-a111-111111111111",
  B = "22222222-2222-4222-a222-222222222222",
  C = "33333333-3333-4333-a333-333333333333";
const wait = () => new Promise((r) => setImmediate(r));
test("incremental sync and resumable authorized restoration use real SQLite checkpoints", async (t) => {
  const h = host();
  let stop;
  try {
    const account = h.load("lib/localFirst/account.ts");
    require.cache[require.resolve("../lib/localFirst/account.ts")] = {
      exports: account,
    };
    const db = h.load("lib/localFirst/database.ts");
    require.cache[require.resolve("../lib/localFirst/database.ts")] = {
      exports: db,
    };
    account.setLocalAccount(A);
    const repo = h.load("lib/localFirst/repository.ts");
    const store = h.load("lib/messageStore.ts");
    const whispers = h.load("lib/privateSnapshotStore.ts");
    const conv = {
      id: C,
      user_a: A,
      user_b: B,
      last_message_at: "2026-11-29T12:00:00Z",
      user_a_last_read_at: null,
      user_b_last_read_at: null,
      last_message_sender_id: B,
    };
    let cloud = Array.from({ length: 250 }, (_, i) => ({
      id: `00000000-0000-4000-a000-${String(i + 1).padStart(12, "0")}`,
      conversation_id: C,
      sender_id: B,
      content: `Cloud ${i + 1}`,
      created_at: new Date(Date.UTC(2026, 10, 29, 12, 0, i)).toISOString(),
      is_view_once: i === 3,
      audio_path:
        i === 3 ? "view-once/private" : i === 4 ? "ordinary/voice" : null,
    }));
    const anonymous = Array.from({ length: 20 }, (_, i) => ({
      id: `anon-${i}`,
      created_at: new Date(Date.UTC(2026, 10, 29, 13, 0, i)).toISOString(),
      message: `Whisper ${i}`,
      image_url: null,
      is_read: false,
      secret_sender_id: "must-not-store",
    })).reverse();
    let requests = 0,
      failAt = 0,
      claimed = [];
    const sequence = [];
    const builder = (table) => {
      let after = "",
        limit = 1000,
        ids;
      const q = {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        or() {
          return this;
        },
        order() {
          return this;
        },
        limit(n) {
          limit = n;
          return this;
        },
        gt(_key, value) {
          after = value;
          return this;
        },
        in(_key, value) {
          ids = value;
          return this;
        },
        then(resolve) {
          if (table === "conversations") {
            sequence.push("conversations");
            return Promise.resolve({
              data: [conv].filter((r) => r.id > after).slice(0, limit),
              error: null,
            }).then(resolve);
          }
          if (table === "messages")
            return Promise.resolve({
              data: anonymous.filter((r) => !ids || ids.includes(r.id)),
              error: null,
            }).then(resolve);
          if (table === "direct_messages")
            return Promise.resolve({
              data: cloud.filter((r) => !ids || ids.includes(r.id)),
              error: null,
            }).then(resolve);
          return Promise.resolve({ data: [], error: null }).then(resolve);
        },
      };
      return q;
    };
    const api = {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: A }, access_token: "test" } },
        }),
      },
      from: builder,
      channel: () => ({
        on() {
          return this;
        },
        subscribe() {
          return this;
        },
      }),
      removeChannel: async () => {},
    };
    h.mocks["../supabase"] = {
      supabase: api,
      authRequest: async (_name, fn) => fn(),
    };
    h.mocks["../dms"] = {
      fetchConversationsPage: async () => ({ rows: [conv], exhausted: true }),
      fetchPreviews: async () => ({ [C]: cloud.at(-1) }),
      fetchUnreadCounts: async () => ({ [C]: 2 }),
      fetchMessages: async (_id, limit, before) => {
        requests++;
        if (failAt && requests === failAt)
          throw new Error("Network interrupted");
        return cloud
          .filter(
            (row) =>
              !before ||
              row.created_at < before.created_at ||
              (row.created_at === before.created_at && row.id < before.id)
          )
          .slice(-limit);
      },
      claimAudio: async (row) => {
        claimed.push(row.id);
        return { uri: "file:///authorized-normal.m4a" };
      },
    };
    h.mocks["../whispers"] = {
      fetchWhispers: async () => anonymous,
      fetchOlderWhispers: async () => [],
    };
    h.mocks["../profile"] = {
      fetchProfile: async () => {
        sequence.push("profile");
        return { id: A };
      },
    };
    h.mocks["../identity"] = {
      generatedAvatarUrl: (id) => `https://example.test/avatar/${id}`,
      ensureAnonNames: async () => {},
    };
    h.mocks["../inboxLive"] = { subscribeInboxLive: () => () => {} };
    h.mocks["../safeNotifications"] = {
      addNotificationReceivedListener: () => ({ remove() {} }),
    };
    h.mocks["../realtime"] = { subscriptionTopic: (value) => value };
    await db.setLocalValue(A, "data-preferences", {
      limitMB: 512,
      autoWifi: false,
      autoMobile: false,
      wifiOnly: true,
      restoreMedia: true,
      automaticRestore: false,
    });
    const sync = h.load("lib/localFirst/sync.ts");
    stop = sync.startPrivateSync(A);
    h.setOnline(true);
    await t.test(
      "local content remains visible while sync merges newer messages and safe anonymous fields",
      async () => {
        await sync.syncPrivateData(A);
        assert.equal((await repo.localInbox(A)).rows.length, 1);
        assert.equal((await store.loadTranscript(A, C)).length, 60);
        const rows = await whispers.readLatestWhispers(A);
        assert.equal(rows.length, 20);
        assert.equal("secret_sender_id" in rows[0], false);
        assert.equal((await sync.getRestoreState(A)).phase, "offered");
      }
    );
    await t.test(
      "interrupted restoration checkpoints completed pages and resumes without duplicates",
      async () => {
        requests = 0;
        failAt = 2;
        await sync.startRestoration(A, { wifiOnly: true, media: true });
        for (let i = 0; i < 1000; i++) {
          const state = await sync.getRestoreState(A);
          if (state.error) break;
          await wait();
        }
        await wait();
        let state = await sync.getRestoreState(A);
        assert.ok(state.error);
        const checkpoint = await db.getLocalValue(
          A,
          `restore:messages:${C}`,
          null
        );
        assert.ok(checkpoint.before);
        assert.equal(checkpoint.done, false);
        assert.equal(sequence.includes("profile"), true);
        await db.closeLocalDatabases();
        failAt = 0;
        await sync.resumeRestoration(A);
        state = await sync.getRestoreState(A);
        assert.equal(state.phase, "complete");
        const count = await db.withAccountDb(A, (d) =>
          d.getFirstAsync("SELECT count(*) AS count FROM messages")
        );
        assert.equal(count.count, 250);
        assert.equal(state.messages, 250);
        assert.deepEqual(claimed, [cloud[4].id]);
        const distinct = await db.withAccountDb(A, (d) =>
          d.getFirstAsync("SELECT count(DISTINCT id) AS count FROM messages")
        );
        assert.equal(distinct.count, 250);
      }
    );
    await t.test(
      "rolling authorization checks remove missed deletions and apply edits",
      async () => {
        const removed = cloud[0];
        cloud = cloud.filter((row) => row.id !== removed.id);
        cloud[1] = {
          ...cloud[1],
          content: "Edited on another device",
          edited_at: new Date().toISOString(),
        };
        await db.setLocalValue(A, "revalidate-after", "");
        await sync.syncPrivateData(A);
        const deleted = await db.withAccountDb(A, (d) =>
          d.getFirstAsync("SELECT id FROM messages WHERE id=?", [removed.id])
        );
        assert.equal(deleted, null);
        const edited = await db.withAccountDb(A, (d) =>
          d.getFirstAsync("SELECT body FROM messages WHERE id=?", [cloud[1].id])
        );
        assert.equal(
          JSON.parse(edited.body).content,
          "Edited on another device"
        );
      }
    );
    stop();
    stop = null;
    await db.closeLocalDatabases();
  } finally {
    stop?.();
    await h.close();
  }
});
