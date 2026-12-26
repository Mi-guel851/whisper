const test = require("node:test"),
  assert = require("node:assert/strict");
const createHost = require("./helpers/local-first-host.cjs");
const A = "11111111-1111-4111-a111-111111111111",
  B = "22222222-2222-4222-a222-222222222222",
  C = "33333333-3333-4333-a333-333333333333";

/**
 * THE TWO ENDS OF A SYNCHRONIZED PAGE.
 *
 * A server page proves what exists inside the range it covers. Reconciling a
 * cache against it may therefore delete rows that the page covered and the
 * server did not return — and nothing else.
 *
 * The upper end is the one that is easy to lose. A message that arrives by
 * Realtime while the page request is still in flight is newer than every row
 * the page contains, so it can never be "missing from the page": it simply
 * postdates it. Deleting it (and writing a tombstone, which would then block it
 * from being saved again) turns a live delivery into a disappearing message.
 */
const at = (i) => `2026-12-02T10:00:${String(i).padStart(2, "0")}.000000Z`;
const message = (i, extra = {}) => ({
  id: `00000000-0000-4000-a000-${String(i).padStart(12, "0")}`,
  conversation_id: C,
  sender_id: B,
  content: `Message ${i}`,
  created_at: at(i),
  is_view_once: false,
  ...extra,
});
const cursor = (i) => ({ created_at: message(i).created_at, id: message(i).id });

function boot() {
  const h = createHost();
  const account = h.load("lib/localFirst/account.ts");
  require.cache[require.resolve("../lib/localFirst/account.ts")] = { exports: account };
  const db = h.load("lib/localFirst/database.ts");
  require.cache[require.resolve("../lib/localFirst/database.ts")] = { exports: db };
  account.setLocalAccount(A);
  return { h, db, repo: h.load("lib/localFirst/repository.ts"), store: h.load("lib/messageStore.ts") };
}

const ids = async (db, conversationId = C) =>
  (await db.withAccountDb(A, (handle) =>
    handle.getAllAsync("SELECT id FROM messages WHERE conversation_id=? ORDER BY sent_at ASC,id ASC", [conversationId])
  )).map((row) => row.id);
const tombstones = async (db) =>
  (await db.withAccountDb(A, (handle) => handle.getAllAsync("SELECT id FROM tombstones WHERE kind='message'")))
    .map((row) => row.id);

test("reconciliation deletes only what the page covered, and never a newer arrival", async () => {
  const { h, db, repo, store } = boot();
  try {
    await repo.saveConversations(A, [{
      id: C, user_a: A, user_b: B, last_message_at: at(5), last_message_sender_id: B,
      user_a_last_read_at: null, user_b_last_read_at: null,
    }]);
    /* 1–2: an older page, already cached. 3–7: the range the server page
       covered, returned as 3, 4, 5 and 7.
       6: a row the server omitted from inside that range (a real deletion).
       8: a Realtime arrival that landed while the request was in flight. */
    await store.saveTranscript(A, C, [1, 2, 3, 4, 5, 6, 7, 8].map((i) => message(i)));

    await store.reconcileCachedRange(A, C, {
      oldest: cursor(3),
      newest: cursor(7),
      reachedStart: false,
      keepIds: [message(3).id, message(4).id, message(5).id, message(7).id],
    });

    const remaining = await ids(db);
    assert.deepEqual(
      remaining,
      [message(1).id, message(2).id, message(3).id, message(4).id, message(5).id, message(7).id, message(8).id],
      "older pages and the newer arrival survive; only the omitted row inside the page is gone"
    );
    assert.deepEqual(await tombstones(db), [message(6).id], "only the row the page actually covered is tombstoned");
    assert.deepEqual(
      await store.readStoredMessages(A, C, [message(8).id]).then((rows) => rows.map((row) => row.id)),
      [message(8).id],
      "the arrival is still readable, so the thread never blinks"
    );
  } finally {
    await h.close();
  }
});

test("the injected store applies the same upper bound", async () => {
  const { h } = boot();
  try {
    const { createMessageStore } = h.load("lib/messageStoreCore.ts");
    const database = await h.sqlite.openDatabaseAsync("reconcile-bound.db");
    await database.execAsync(
      `CREATE TABLE messages(conversation_id TEXT NOT NULL,id TEXT NOT NULL,sent_at INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(conversation_id,id));`
    );
    const store = createMessageStore(async () => database, () => {});
    await store.saveTranscript(C, [message(1), message(2), message(3), message(4)]);
    await store.reconcileCachedRange(C, {
      oldest: cursor(2),
      newest: cursor(3),
      reachedStart: false,
      keepIds: [message(2).id, message(3).id],
    });
    const left = (await database.getAllAsync("SELECT id FROM messages ORDER BY sent_at ASC")).map((row) => row.id);
    assert.deepEqual(
      left,
      [message(1).id, message(2).id, message(3).id, message(4).id],
      "the store keeps rows outside the page and ignores anything above it"
    );
    await database.closeAsync();
  } finally {
    await h.close();
  }
});
