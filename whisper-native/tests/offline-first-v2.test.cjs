const test = require("node:test"),
  assert = require("node:assert/strict");
const createHost = require("./helpers/local-first-host.cjs");
const A = "11111111-1111-4111-a111-111111111111",
  B = "22222222-2222-4222-a222-222222222222",
  CONV = "33333333-3333-4333-a333-333333333333";
const message = (i, extra = {}) => ({
  id: `00000000-0000-4000-a000-${String(i).padStart(12, "0")}`,
  conversation_id: CONV,
  sender_id: B,
  content: `findme ${i}`,
  created_at: `2026-11-29T12:00:${String(Math.floor(i / 1000) % 60).padStart(2, "0")}.${String(i % 1000).padStart(6, "0")}Z`,
  is_view_once: false,
  ...extra,
});

test("offline-first v2: structured profiles, cursors, account prefs, search, restart", async (t) => {
  const h = createHost();
  try {
    const account = h.load("lib/localFirst/account.ts");
    require.cache[require.resolve("../lib/localFirst/account.ts")] = { exports: account };
    const db = h.load("lib/localFirst/database.ts");
    require.cache[require.resolve("../lib/localFirst/database.ts")] = { exports: db };
    account.setLocalAccount(A);
    const repo = h.load("lib/localFirst/repository.ts");
    const store = h.load("lib/messageStore.ts");
    const conversation = {
      id: CONV, user_a: A, user_b: B,
      last_message_at: "2026-11-29T12:00:00Z", last_message_sender_id: B,
      user_a_last_read_at: null, user_b_last_read_at: null,
    };
    await repo.saveConversations(A, [conversation]);
    await store.saveTranscript(A, CONV, [message(1), message(2, { content: "other words" }), message(3)]);

    await t.test("profile fragments merge instead of clobbering the full row", async () => {
      await repo.saveProfileLocal(A, {
        id: B, username: "bibi", bio: "hello", avatar_url: "https://x.test/a.png",
        created_at: "2026-01-01T00:00:00Z", display_name: null,
      });
      await repo.saveProfileLocal(A, { id: B, anon_name: "quiet-otter" });
      const merged = await repo.localProfile(A, B);
      assert.equal(merged.username, "bibi");
      assert.equal(merged.bio, "hello");
      assert.equal(merged.avatar_url, "https://x.test/a.png");
      assert.equal(merged.anon_name, "quiet-otter", "the fragment lands without erasing the profile");
    });

    await t.test("sync cursors move only forward and reachedStart is sticky", async () => {
      await repo.setConversationSyncCursor(A, CONV, { id: message(2).id, created_at: message(2).created_at });
      await repo.advanceConversationSyncCursor(A, CONV, message(1));
      let cursor = await repo.getConversationSyncCursor(A, CONV);
      assert.equal(cursor.id, message(2).id, "an older arrival must not rewind the cursor");
      await repo.advanceConversationSyncCursor(A, CONV, message(3));
      cursor = await repo.getConversationSyncCursor(A, CONV);
      assert.equal(cursor.id, message(3).id);
      await repo.setConversationSyncCursor(A, CONV, { id: message(3).id, created_at: message(3).created_at }, true);
      cursor = await repo.getConversationSyncCursor(A, CONV);
      assert.equal(cursor.reachedStart, true);
      const newest = await repo.localNewestServerMessage(A, CONV);
      assert.equal(newest.id, message(3).id);
    });

    await t.test("account prefs keep values locally and track unconfirmed writes separately", async () => {
      await repo.saveLocalAccountPrefs(A, { verified_only_dms: true }, { pending: true });
      let prefs = await repo.localAccountPrefs(A);
      assert.equal(prefs.values.verified_only_dms, true);
      assert.equal(prefs.pending.verified_only_dms, true, "unconfirmed value stays pending");
      await repo.saveLocalAccountPrefs(A, { verified_only_dms: true });
      prefs = await repo.localAccountPrefs(A);
      assert.equal(prefs.values.verified_only_dms, true);
      assert.equal(prefs.pending.verified_only_dms, undefined, "server confirmation clears only that key");

      await repo.saveLocalAccountPrefs(A, { notification_prefs: { notify_replies: false } }, { pending: true });
      await repo.saveLocalAccountPrefs(A, { notification_prefs: { notify_calls: false } });
      prefs = await repo.localAccountPrefs(A);
      assert.equal(prefs.values.notification_prefs.notify_replies, false);
      assert.equal(prefs.pending.notification_prefs.notify_replies, false, "other pending keys survive a confirm");
      assert.equal(prefs.pending.notification_prefs.notify_calls, undefined);
    });

    await t.test("message search finds local content and never tombstoned rows", async () => {
      let hits = await repo.searchMessages(A, "findme", 10);
      assert.deepEqual(hits.map((hit) => hit.message_id), [message(3).id, message(1).id]);
      await repo.tombstoneMessage(A, message(3).id, CONV);
      hits = await repo.searchMessages(A, "findme", 10);
      assert.deepEqual(hits.map((hit) => hit.message_id), [message(1).id], "deleted content cannot reappear in search");
      assert.equal(hits[0].conversation_id, CONV);
    });

    await t.test("profiles, cursors and prefs survive a database restart", async () => {
      await db.closeLocalDatabases();
      const merged = await repo.localProfile(A, B);
      assert.equal(merged.username, "bibi");
      const cursor = await repo.getConversationSyncCursor(A, CONV);
      assert.equal(cursor.id, message(3).id);
      assert.equal(cursor.reachedStart, true);
      const prefs = await repo.localAccountPrefs(A);
      assert.equal(prefs.values.verified_only_dms, true);
      assert.equal(prefs.pending.notification_prefs.notify_replies, false);
    });
  } finally {
    await h.close();
  }
});
