const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const createHost = require("./helpers/local-first-host.cjs");
const A = "11111111-1111-4111-a111-111111111111",
  B = "22222222-2222-4222-a222-222222222222",
  C = "33333333-3333-4333-a333-333333333333";
test("persistent media manager and secure credentials", async (t) => {
  const h = createHost();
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
    await repo.saveConversations(A, [
      { id: C, user_a: A, user_b: B, last_message_at: null },
    ]);
    await db.withAccountDb(A, (d) =>
      d.runAsync(
        "INSERT INTO messages(conversation_id,id,sent_at,body) VALUES(?,?,?,?)",
        [C, "one", 1, "{}"]
      )
    );
    const media = h.load("lib/localFirst/media.ts");
    await t.test(
      "ordinary voice downloads are deduplicated and playable offline after restart",
      async () => {
        h.setOnline(true);
        const input = {
          owner: A,
          id: "voice:one",
          kind: "voice",
          conversationId: C,
          messageId: "one",
          source: async () => "https://example.test/voice.m4a",
          extension: "m4a",
        };
        const [first, second] = await Promise.all([
          media.resolveMedia(input),
          media.resolveMedia(input),
        ]);
        assert.equal(first, second);
        assert.ok(first.startsWith(h.FS.documentDirectory));
        assert.equal(h.downloads, 1);
        h.setOnline(false);
        await db.closeLocalDatabases();
        const cold = h.load("lib/localFirst/media.ts");
        let remote = 0;
        const reopened = await cold.resolveMedia({
          ...input,
          source: async () => {
            remote++;
            throw new Error("must not fetch offline");
          },
        });
        assert.equal(reopened, first);
        assert.equal(remote, 0);
      }
    );
    await t.test(
      "view-once data is rejected before a remote source or disk write",
      async () => {
        let called = 0;
        await assert.rejects(
          media.resolveMedia({
            owner: A,
            id: "secret-once",
            kind: "voice",
            viewOnce: true,
            source: async () => {
              called++;
              return "https://example.test/secret";
            },
          }),
          /View-once/
        );
        assert.equal(called, 0);
      }
    );
    await t.test(
      "corrupted local audio is rejected and offline playback fails promptly",
      async () => {
        const uri = await media.localMedia(A, "voice:one");
        fs.appendFileSync(uri.replace("file://", ""), "corrupt");
        assert.equal(await media.localMedia(A, "voice:one"), null);
        await assert.rejects(
          media.resolveMedia({
            owner: A,
            id: "voice:one",
            kind: "voice",
            source: async () => {
              throw new Error("unexpected fetch");
            },
          }),
          /Not downloaded/
        );
      }
    );
    await t.test("concurrent downloads never exceed two", async () => {
      h.setOnline(true);
      await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          media.resolveMedia({
            owner: A,
            id: `download-${i}`,
            kind: "image",
            source: async () => `https://example.test/${i}.jpg`,
          })
        )
      );
      assert.equal(h.peakDownloads, 2);
    });
    await t.test(
      "clear downloaded media protects pending staging and measures real sizes",
      async () => {
        const source = path.join(h.directory, "recording.m4a");
        fs.writeFileSync(source, Buffer.alloc(512, 5));
        const uri = await media.retainMedia({
          owner: A,
          id: "outgoing:protected",
          uri: `file://${source}`,
          kind: "staging",
          protected: true,
          viewOnce: true,
          conversationId: C,
          extension: "m4a",
        });
        const usage = await media.storageUsage(A);
        assert.equal(usage.pending, 512);
        assert.ok(usage.database > 0);
        await media.evictMedia(A);
        assert.equal(await media.localMedia(A, "outgoing:protected"), uri);
        assert.ok(fs.existsSync(uri.replace("file://", "")));
        const cleared = await media.storageUsage(A);
        assert.equal(cleared.downloaded, 0);
        assert.equal(cleared.pending, 512);
      }
    );
    await t.test(
      "revoked conversations and other accounts cannot resolve private media",
      async () => {
        await repo.revokeConversation(A, C);
        assert.equal(await media.localMedia(A, "outgoing:protected"), null);
        account.setLocalAccount(B);
        await assert.rejects(media.localMedia(A, "outgoing:protected"));
        assert.equal(await media.localMedia(B, "outgoing:protected"), null);
        account.setLocalAccount(A);
      }
    );
    await t.test(
      "large credentials use secure chunks and logout removes active chunks",
      async () => {
        const secure = h.load("lib/localFirst/secureSession.ts");
        const value = JSON.stringify({ token: "private".repeat(1500) });
        await secure.writeSecureSession("sb-test-auth-token", value);
        assert.equal(
          await secure.readSecureSession("sb-test-auth-token"),
          value
        );
        assert.ok(
          [...h.secret.values()].every((v) => Buffer.byteLength(v) <= 1100)
        );
        await secure.writeSecureSession("sb-test-auth-token", "rotated");
        assert.equal(
          await secure.readSecureSession("sb-test-auth-token"),
          "rotated"
        );
        await secure.deleteSecureSession("sb-test-auth-token");
        assert.equal(
          await secure.readSecureSession("sb-test-auth-token"),
          null
        );
        assert.equal(
          [...h.secret.keys()].filter((key) => key.startsWith("whisper.auth."))
            .length,
          0
        );
      }
    );
    await db.closeLocalDatabases();
  } finally {
    await h.close();
  }
});
