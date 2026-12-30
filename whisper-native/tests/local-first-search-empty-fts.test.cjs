const test = require("node:test"),
  assert = require("node:assert/strict");
const createHost = require("./helpers/local-first-host.cjs");
const A = "11111111-1111-4111-a111-111111111111",
  B = "22222222-2222-4222-a222-222222222222",
  C = "33333333-3333-4333-a333-333333333333",
  D = "44444444-4444-4444-a444-444444444444";

/**
 * Empty-FTS / tombstone / purge-chunking behaviour, in its own process:
 * the host harness memoises modules per process, so a second boot in
 * local-first-search.test.cjs would talk to the first test's database.
 */
function bootHost() {
  const h = createHost();
  const account = h.load("lib/localFirst/account.ts");
  require.cache[require.resolve("../lib/localFirst/account.ts")] = { exports: account };
  const db = h.load("lib/localFirst/database.ts");
  require.cache[require.resolve("../lib/localFirst/database.ts")] = { exports: db };
  account.setLocalAccount(A);
  const repo = h.load("lib/localFirst/repository.ts");
  const store = h.load("lib/messageStore.ts");
  return { h, db, repo, store };
}
const message = (i, extra = {}) => ({
  id: `00000000-0000-4000-a000-${String(i).padStart(12, "0")}`,
  conversation_id: C,
  sender_id: B,
  content: `Message ${i}`,
  created_at: `2026-12-01T09:00:${String(i % 60).padStart(2, "0")}.000000Z`,
  is_view_once: false,
  ...extra,
});
const conversation = (id) => ({
  id, user_a: A, user_b: B,
  last_message_at: "2026-12-01T09:00:00Z", last_message_sender_id: B,
  user_a_last_read_at: null, user_b_last_read_at: null,
});

test("empty FTS answer skips the LIKE scan, tombstones hide conversation hits, purge chunks", async () => {
  const { h, db, repo, store } = bootHost();
  try {
    await repo.saveConversations(A, [conversation(C), conversation(D)]);
    await store.saveTranscript(A, C, [message(1, { content: "Hello world from the train" })]);
    await store.saveTranscript(A, D, [message(2, { conversation_id: D, content: "world peace" })]);

    /* Mid-word only LIKE could match it; with a ready FTS index an empty
       result is final — no leading-wildcard full scan per no-hit keystroke. */
    assert.deepEqual(await repo.searchMessages(A, "orld"), []);
    assert.deepEqual([...(await repo.searchConversationIds(A, "orld"))], []);
    assert.deepEqual([...(await repo.searchConversationIds(A, "world"))].sort(), [C, D].sort());

    /* A tombstone whose message/index rows still exist (delete not yet
       reconciled) must hide the conversation hit, not just the message hit. */
    await db.withAccountDb(A, (handle) =>
      handle.runAsync(
        "INSERT OR REPLACE INTO tombstones(kind,id,conversation_id,stamp) VALUES(?,?,?,?)",
        ["message", message(2).id, D, Date.now()]
      )
    );
    assert.deepEqual([...(await repo.searchConversationIds(A, "world"))], [C]);
    assert.deepEqual((await repo.searchMessages(A, "world")).map((hit) => hit.message_id), [message(1).id]);

    /* Expiry purge past the 400-placeholder chunk boundary, for both the
       conversation list and the doomed message ids. */
    const old = [];
    for (let i = 0; i < 450; i++)
      old.push(message(1000 + i, { content: `old ${i}`, created_at: "2026-11-01T09:00:00.000Z" }));
    await store.saveTranscript(A, C, old);
    const manyIds = [C, ...Array.from({ length: 450 }, (_, i) => `missing-${i}`)];
    const purged = await repo.purgeExpiredLocalMessages(A, manyIds, Date.parse("2026-12-01T00:00:00Z"));
    assert.equal(purged, 450);
    assert.deepEqual(await repo.searchMessages(A, "old"), []);
    assert.deepEqual((await repo.searchMessages(A, "world")).map((hit) => hit.message_id), [message(1).id],
      "fresh messages survive the purge");
  } finally {
    await h.close();
  }
});
