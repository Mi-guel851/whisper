const test = require("node:test"),
  assert = require("node:assert/strict");
const createHost = require("./helpers/local-first-host.cjs");
const A = "11111111-1111-4111-a111-111111111111",
  B = "22222222-2222-4222-a222-222222222222",
  C = "33333333-3333-4333-a333-333333333333",
  D = "44444444-4444-4444-a444-444444444444";

/**
 * OFFLINE MESSAGE SEARCH — exercised against a real SQLite engine.
 *
 * The inbox's search box is the one local-first screen that cannot be served
 * by a keyset read: it has to look *inside* every cached message. These tests
 * pin the three properties that make that safe:
 *
 *   1. The index answers with the same rows the literal scan did (prefix,
 *      several terms, case and accents, newest first, visibility rules).
 *   2. It stays exact across every write path — batched replaces, edits,
 *      deletes — through SQLite triggers, not call-site bookkeeping.
 *   3. It is optional. A build whose SQLite has no FTS5 (or a damaged index)
 *      still answers search through the scan, with nothing lost.
 */
function bootHost() {
  const h = createHost();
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
  const index = h.load("lib/localFirst/searchIndex.ts");
  const core = h.load("lib/localFirst/searchIndexCore.ts");
  return { h, account, db, repo, store, index, core };
}

const at = (i) => `2026-12-01T09:00:${String(i % 60).padStart(2, "0")}.${String(i % 1000).padStart(6, "0")}Z`;
const message = (i, extra = {}) => ({
  id: `00000000-0000-4000-a000-${String(i).padStart(12, "0")}`,
  conversation_id: C,
  sender_id: B,
  content: `Message ${i}`,
  created_at: at(i),
  is_view_once: false,
  ...extra,
});

const conversation = (id, extra = {}) => ({
  id,
  user_a: A,
  user_b: B,
  last_message_at: "2026-12-01T09:00:00Z",
  last_message_sender_id: B,
  user_a_last_read_at: null,
  user_b_last_read_at: null,
  ...extra,
});

test("the match expression is safe for arbitrary typed text", () => {
  const { core } = bootHost();
  assert.equal(core.ftsMatchExpression("hello world"), '"hello"* AND "world"*');
  assert.equal(core.ftsMatchExpression("  HELLO   hello  "), '"hello"*');
  assert.equal(
    core.ftsMatchExpression('bad "quote\' OR * NEAR('),
    '"bad"* AND "quote"* AND "or"* AND "near"*',
    "punctuation and operators can never reach the FTS parser"
  );
  assert.equal(core.ftsMatchExpression("😀🔥 🎉"), null, "emoji-only queries fall back to the literal scan");
  assert.equal(core.ftsMatchExpression("   "), null);
  assert.equal(
    core.ftsMatchExpression("a b c d e f g h i j k l"),
    '"a"* AND "b"* AND "c"* AND "d"* AND "e"* AND "f"* AND "g"* AND "h"*',
    "the term list is capped"
  );
  assert.deepEqual(core.SEARCH_INDEX_DDL.filter((sql) => /TRIGGER/.test(sql)).length, 3);
});

test("cached messages stay searchable offline, through every write path", async (t) => {
  const { h, db, repo, store, index } = bootHost();
  try {
    await repo.saveConversations(A, [conversation(C), conversation(D)]);
    await store.saveTranscript(A, C, [
      message(1, { content: "Hello world from the train" }),
      message(2, { content: "the Café is closed" }),
      message(3, { content: "dinner at eight" }),
    ]);
    await store.saveTranscript(A, D, [
      message(4, { conversation_id: D, content: "world peace, eventually" }),
    ]);

    await t.test("prefix, several terms, case and accents all match", async () => {
      const hits = await repo.searchMessages(A, "worl");
      assert.deepEqual(
        hits.map((hit) => hit.content).sort(),
        ["Hello world from the train", "world peace, eventually"]
      );
      assert.deepEqual((await repo.searchMessages(A, "HELLO TRAIN")).map((h) => h.message_id), [message(1).id]);
      assert.deepEqual((await repo.searchMessages(A, "cafe")).map((h) => h.message_id), [message(2).id]);
      assert.deepEqual([...(await repo.searchConversationIds(A, "world"))].sort(), [C, D].sort());
    });

    await t.test("results are newest first and carry the scroll anchor", async () => {
      const hits = await repo.searchMessages(A, "world");
      assert.deepEqual(hits.map((hit) => hit.created_at), [at(4), at(1)].sort().reverse());
      assert.equal(hits[0].message_id, message(4).id);
      assert.ok(hits[0].content.length > 0);
    });

    await t.test("a replace keeps exactly one index row, with the new text", async () => {
      await store.saveTranscript(A, C, [message(1, { content: "Hello platform nine" })]);
      assert.deepEqual(await repo.searchMessages(A, "train"), [], "the replaced text is gone");
      const replaced = await repo.searchMessages(A, "platform");
      assert.deepEqual(replaced.map((hit) => hit.message_id), [message(1).id]);
      const hits = await repo.searchMessages(A, "hello");
      assert.equal(hits.length, 1, "the message is indexed once, not twice");
    });

    await t.test("an edit is searchable and the old text is not", async () => {
      await store.saveTranscript(A, C, [message(3, { content: "supper at nine" })]);
      assert.deepEqual((await repo.searchMessages(A, "supper")).map((h) => h.message_id), [message(3).id]);
      assert.deepEqual(await repo.searchMessages(A, "dinner"), [], "the edited-away text stops matching");
      assert.deepEqual(await repo.searchMessages(A, "eight"), []);
    });

    await t.test("a direct UPDATE of the stored body is reindexed too", async () => {
      /* No current write path updates a row in place, but the trigger covers
         one anyway: a future path must not silently produce a stale index. */
      await db.withAccountDb(A, (handle) =>
        handle.runAsync("UPDATE messages SET body=? WHERE id=?", [
          JSON.stringify(message(3, { content: "edited in place, loudly" })),
          message(3).id,
        ])
      );
      assert.deepEqual((await repo.searchMessages(A, "loudly")).map((h) => h.message_id), [message(3).id]);
      assert.deepEqual(await repo.searchMessages(A, "supper"), [], "the previous text is no longer indexed");
    });

    await t.test("tombstoned, pending and revoked conversations never match", async () => {
      await repo.tombstoneMessage(A, message(2).id, C);
      assert.deepEqual(await repo.searchMessages(A, "cafe"), [], "a deleted message cannot reappear as a hit");
      await repo.saveConversations(A, [conversation(C)], true);
      assert.deepEqual([...(await repo.searchConversationIds(A, "world"))], [], "revoked chats are excluded");
      const direct = await db.withAccountDb(A, (handle) =>
        handle.getAllAsync("SELECT message_id FROM search_docs WHERE conversation_id=?", [D])
      );
      assert.equal(direct.length, 1);
    });

    await t.test("a restart keeps the index, and a missing index is rebuilt", async () => {
      await db.closeLocalDatabases();
      index.resetSearchIndexCache();
      assert.deepEqual(
        (await repo.searchMessages(A, "platform")).map((hit) => hit.message_id),
        [message(1).id],
        "the index is persisted, not rebuilt on every launch"
      );

      /* A database from an older build, or an index a previous attempt never
         finished: no tables, no triggers, no state. Every cached message has
         to become searchable again — including one written before the index
         existed at all. */
      await db.withAccountDb(A, async (handle) => {
        await handle.execAsync(
          "DROP TRIGGER IF EXISTS messages_search_ai; DROP TRIGGER IF EXISTS messages_search_au; DROP TRIGGER IF EXISTS messages_search_ad;"
        );
        await handle.execAsync("DROP TABLE IF EXISTS message_search; DROP TABLE IF EXISTS search_docs;");
        await handle.runAsync("DELETE FROM sync_state WHERE key=?", ["search-index"]);
      });
      index.resetSearchIndexCache();
      await store.saveTranscript(A, C, [message(9, { content: "written before any index" })]);
      assert.deepEqual(
        (await repo.searchMessages(A, "written")).map((hit) => hit.message_id),
        [message(9).id],
        "the backfill covers messages written before the index existed"
      );
      assert.deepEqual(
        (await repo.searchMessages(A, "platform")).map((hit) => hit.message_id),
        [message(1).id],
        "and every message that was already cached"
      );
      assert.deepEqual([...(await repo.searchConversationIds(A, "written"))], [C]);
    });

    await t.test("without FTS5 the scan answers, and nothing is lost", async () => {
      /* A build whose SQLite has no FTS5 records itself as unavailable; the
         index tables are not there to consult. Search must still work. */
      await db.withAccountDb(A, async (handle) => {
        await handle.execAsync(
          "DROP TRIGGER IF EXISTS messages_search_ai; DROP TRIGGER IF EXISTS messages_search_au; DROP TRIGGER IF EXISTS messages_search_ad;"
        );
        await handle.execAsync("DROP TABLE IF EXISTS message_search; DROP TABLE IF EXISTS search_docs;");
        await handle.runAsync("INSERT OR REPLACE INTO sync_state(key,value) VALUES(?,?)", [
          "search-index",
          JSON.stringify({ state: "unavailable", version: 1 }),
        ]);
      });
      index.resetSearchIndexCache();
      const hits = await repo.searchMessages(A, "written");
      assert.deepEqual(hits.map((hit) => hit.message_id), [message(9).id]);
      assert.deepEqual([...(await repo.searchConversationIds(A, "written"))], [C]);
    });

    await t.test("a substring inside a word still matches the literal scan", async () => {
      await store.saveTranscript(A, C, [message(10, { content: "unbelievable news" })]);
      const hits = await repo.searchMessages(A, "lieva");
      assert.deepEqual(
        hits.map((hit) => hit.message_id),
        [message(10).id],
        "mid-word search keeps the LIKE semantics the old search had"
      );
    });
  } finally {
    await h.close();
  }
});
