import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createMessageStore, hydrateCachedTranscript, normalizeCachedTranscript } from "../lib/messageStoreCore.ts";
import { reconcileOlderMessages, diffTranscriptCache } from "../lib/messageHistoryCore.ts";

const tick = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};

function message(id, conversation = "chat-a", extra = {}) {
  return {
    id: `id-${String(id).padStart(5, "0")}`,
    conversation_id: conversation,
    sender_id: "sender",
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, Number(id) || 0)).toISOString(),
    content: `message ${id}`,
    ...extra,
  };
}

/** Run the production SQL against SQLite itself, with async bridge-like turns. */
function database() {
  const raw = new DatabaseSync(":memory:");
  const statements = [];
  let failOnRun = 0;
  let runCount = 0;
  const db = {
    async execAsync(sql) { await tick(); raw.exec(sql); },
    async runAsync(sql, params) {
      await tick();
      statements.push({ sql, params });
      if (failOnRun && ++runCount === failOnRun) { failOnRun = 0; throw new Error("simulated disk failure"); }
      return raw.prepare(sql).run(...params);
    },
    async getAllAsync(sql, params) { await tick(); return raw.prepare(sql).all(...params); },
    async withTransactionAsync(task) {
      await this.execAsync("BEGIN");
      try { await task(); await this.execAsync("COMMIT"); }
      catch (error) { await this.execAsync("ROLLBACK"); throw error; }
    },
  };
  return { raw, db, statements, failOnRun(n) { failOnRun = n; runCount = 0; } };
}

test("async SQLite batches real SQL, loads newest rows in order, and keeps chats separate", async () => {
  const fixture = database();
  let opens = 0;
  const store = createMessageStore(async () => { opens++; return fixture.db; });
  const rows = Array.from({ length: 125 }, (_, i) => message(i));
  await store.saveTranscript("chat-a", rows);
  await store.saveTranscript("chat-b", [message(500, "chat-b")]);
  assert.equal(opens, 1);
  assert.equal(fixture.statements.filter(({ sql }) => sql.startsWith("INSERT")).length, 5);
  assert.ok(fixture.statements.every(({ params }) => params.length <= 160));
  assert.deepEqual(await store.loadTranscript("chat-a", 3), rows.slice(-3));
  assert.equal((await store.loadTranscript("chat-a")).length, 120);
  assert.deepEqual(await store.loadTranscript("chat-b"), [message(500, "chat-b")]);
  await store.removeTranscriptMessages("chat-a", [rows[123].id]);
  assert.deepEqual(await store.loadTranscript("chat-a", 3), [rows[121], rows[122], rows[124]]);
  assert.deepEqual(await store.loadTranscript("chat-b"), [message(500, "chat-b")]);
  await store.clearTranscript("chat-a");
  assert.equal(await store.loadTranscript("chat-a"), null);
  assert.deepEqual(await store.loadTranscript("chat-b"), [message(500, "chat-b")]);
  await store.clearTranscript();
  assert.equal(await store.loadTranscript("chat-b"), null);
  fixture.raw.close();
});

test("queued writes, reads, edits, and deletes retain call order across a delayed open", async () => {
  const fixture = database();
  const opening = deferred();
  const store = createMessageStore(() => opening.promise);
  const first = message(1), edited = { ...first, content: "new version" }, second = message(2);
  const write = store.saveTranscript("chat-a", [first]);
  const readBetween = store.loadTranscript("chat-a");
  const change = store.saveTranscript("chat-a", [edited, second]);
  const remove = store.removeTranscriptMessages("chat-a", [first.id]);
  const finalRead = store.loadTranscript("chat-a");
  await tick();
  assert.equal(fixture.statements.length, 0, "the caller does not block waiting for SQLite to open");
  opening.resolve(fixture.db);
  await write;
  assert.deepEqual(await readBetween, [first]);
  await Promise.all([change, remove]);
  assert.deepEqual(await finalRead, [second], "an older save cannot resurrect a later deletion");
  fixture.raw.close();
});

test("a failed batch rolls back atomically and the next queued operation still runs", async () => {
  const fixture = database();
  const warnings = [];
  const store = createMessageStore(async () => fixture.db, (...args) => warnings.push(args));
  const original = message(1000);
  await store.saveTranscript("chat-a", [original]);
  fixture.failOnRun(2); // fail the second INSERT within a 100-row transaction
  await store.saveTranscript("chat-a", Array.from({ length: 100 }, (_, i) => message(i)));
  assert.deepEqual(await store.loadTranscript("chat-a"), [original]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0][0], /save failed/);
  const recovery = message(2000);
  await store.saveTranscript("chat-a", [recovery]);
  assert.deepEqual(await store.loadTranscript("chat-a"), [original, recovery]);
  fixture.raw.close();
});

test("missing native SQLite returns a cache miss without throwing or poisoning later calls", async () => {
  const warnings = [];
  let attempts = 0;
  const store = createMessageStore(async () => { attempts++; throw new Error("native module missing"); }, (...args) => warnings.push(args));
  assert.equal(await store.loadTranscript("chat-a"), null);
  await store.saveTranscript("chat-a", [message(1)]);
  await store.removeTranscriptMessages("chat-a", ["id-00001"]);
  assert.equal(await store.loadTranscript("chat-a"), null);
  assert.equal(attempts, 1);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0][0], /falling back to blob cache/);
});

test("valid JSON with malformed message fields is never handed to the chat renderer", async () => {
  const fixture = database();
  const store = createMessageStore(async () => fixture.db);
  const good = message(1);
  await store.saveTranscript("chat-a", [good]);
  const corrupt = [
    ["bad-json", "{broken"],
    ["bad-null", "null"],
    ["bad-object", JSON.stringify({})],
    ["bad-content", JSON.stringify(message(2, "chat-a", { id: "bad-content", content: { text: "private" } }))],
    ["bad-wave", JSON.stringify(message(3, "chat-a", { id: "bad-wave", audio_waveform: "not-an-array" }))],
    ["bad-date", JSON.stringify(message(4, "chat-a", { id: "bad-date", created_at: "not-a-date" }))],
    ["bad-conversation", JSON.stringify(message(5, "another-chat", { id: "bad-conversation" }))],
    ["bad-id", JSON.stringify(message(6, "chat-a", { id: "different-id" }))],
  ];
  const insert = fixture.raw.prepare("INSERT INTO messages (conversation_id,id,sent_at,body) VALUES (?,?,?,?)");
  corrupt.forEach(([id, body], i) => insert.run("chat-a", id, 9999999999000 + i, body));
  assert.deepEqual(await store.loadTranscript("chat-a"), [good]);
  const malformedBlob = [null, "oops", { ...good, content: [] }, message(8, "chat-b"), good, { ...good, content: "updated" }];
  assert.deepEqual(normalizeCachedTranscript(malformedBlob, "chat-a"), [{ ...good, content: "updated" }]);
  assert.deepEqual(normalizeCachedTranscript({ length: 2 }, "chat-a"), []);
  fixture.raw.close();
});

test("a stale older page cannot be written ahead of its reconciled deletion", () => {
  const before = message(10), removed = message(8), retained = message(7);
  const snapshot = new Map([[before.id, before], [removed.id, removed], [retained.id, retained]]);
  const current = [retained, before]; // realtime deleted id 8 while the page was in flight
  const stalePage = [retained, removed];
  const next = reconcileOlderMessages(current, stalePage, snapshot, before, 60);
  assert.deepEqual(next.map((row) => row.id), [retained.id, before.id]);
  const persistedAfterDelete = new Map(current.map((row) => [row.id, row]));
  assert.equal(diffTranscriptCache(persistedAfterDelete, next).changed.some((row) => row.id === removed.id), false);
});


test("hydration prefers a prompt SQLite answer and reads the blob only on a miss", async () => {
  const row = message(1), blob = message(2);
  let blobReads = 0;
  const loadBlob = async () => { blobReads++; return [blob]; };
  assert.deepEqual(await hydrateCachedTranscript("chat-a", async () => [row], loadBlob), [row]);
  assert.equal(blobReads, 0);
  assert.deepEqual(await hydrateCachedTranscript("chat-a", async () => null, loadBlob), [blob]);
  assert.equal(blobReads, 1);
});

test("stalled SQLite falls back to the blob and a late error cannot reject the hydration", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const disk = deferred(), blob = message(2);
  let blobReads = 0;
  const result = hydrateCachedTranscript("chat-a", () => disk.promise, async () => { blobReads++; return [null, blob]; });
  await Promise.resolve();
  assert.equal(blobReads, 0);
  t.mock.timers.tick(250);
  assert.deepEqual(await result, [blob]);
  assert.equal(blobReads, 1);
  disk.reject(new Error("late disk failure"));
  await tick();
});

test("if the blob is absent, a late SQLite answer can still hydrate the open chat", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const disk = deferred(), row = message(1);
  let finished = false;
  const result = hydrateCachedTranscript("chat-a", () => disk.promise, async () => null).then((value) => { finished = true; return value; });
  await Promise.resolve();
  t.mock.timers.tick(250);
  await Promise.resolve(); await Promise.resolve();
  assert.equal(finished, false);
  disk.resolve([row]);
  assert.deepEqual(await result, [row]);
});


test("after the budget a slow blob cannot hold up SQLite that has finished", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const disk = deferred(), blob = deferred(), row = message(1);
  const result = hydrateCachedTranscript("chat-a", () => disk.promise, () => blob.promise);
  await Promise.resolve();
  t.mock.timers.tick(250);
  await Promise.resolve();
  disk.resolve([row]);
  assert.deepEqual(await result, [row]);
  blob.reject(new Error("late blob failure"));
  await tick();
});

test("server-first cache reconciliation removes only its authoritative range and preserves newer live rows", async () => {
  const fixture = database();
  const store = createMessageStore(async () => fixture.db);
  const cached = Array.from({ length: 100 }, (_, index) => message(index));
  const other = message(75, "chat-b");
  await store.saveTranscript("chat-a", cached);
  await store.saveTranscript("chat-b", [other]);
  // Server owns id 50 onward. id 90 was a concurrent live insert that must be
  // kept even though it was not present in the in-flight server response.
  const keep = [cached[50].id, cached[60].id, cached[90].id];
  await store.reconcileCachedRange("chat-a", { oldest: cached[50], reachedStart: false, keepIds: keep });
  const rows = await store.loadTranscript("chat-a", 1000);
  assert.deepEqual(rows, [...cached.slice(0, 50), cached[50], cached[60], cached[90]]);
  assert.deepEqual(await store.loadTranscript("chat-b"), [other]);

  // A complete empty server result can clear every old row, while preserving a
  // locally/realtime changed row and allowing later writes to remain ordered.
  const later = message(300);
  const cleanup = store.reconcileCachedRange("chat-a", { oldest: null, reachedStart: true, keepIds: [cached[90].id] });
  const laterWrite = store.saveTranscript("chat-a", [later]);
  await Promise.all([cleanup, laterWrite]);
  assert.deepEqual(await store.loadTranscript("chat-a"), [cached[90], later]);
  await store.reconcileCachedRange("chat-a", { oldest: null, reachedStart: false, keepIds: [] });
  assert.deepEqual(await store.loadTranscript("chat-a"), [cached[90], later]);
  fixture.raw.close();
});

test("range cleanup never drops an older microsecond timestamp at the millisecond boundary", async () => {
  const fixture = database();
  const store = createMessageStore(async () => fixture.db);
  const boundary = message(1, "chat-a", { id: "id-b", created_at: "2026-01-01T00:00:05.000900Z" });
  const olderMicros = message(2, "chat-a", { id: "id-z", created_at: "2026-01-01T00:00:05.000100Z" });
  const olderTie = message(3, "chat-a", { id: "id-a", created_at: boundary.created_at });
  const newerTie = message(4, "chat-a", { id: "id-c", created_at: boundary.created_at });
  const definitelyNewer = message(5, "chat-a", { id: "id-d", created_at: "2026-01-01T00:00:05.001000Z" });
  await store.saveTranscript("chat-a", [boundary, olderMicros, olderTie, newerTie, definitelyNewer]);
  await store.reconcileCachedRange("chat-a", { oldest: boundary, reachedStart: false, keepIds: [boundary.id] });
  const ids = (await store.loadTranscript("chat-a", 100)).map((row) => row.id).sort();
  assert.deepEqual(ids, ["id-a", "id-b", "id-z"]);
  fixture.raw.close();
});


test("offline older pages use stable cursors and remain isolated by conversation", async () => {
  const fixture = database();
  const store = createMessageStore(async () => fixture.db);
  try {
    const at = "2026-01-01T00:00:10.000Z";
    const rows = [message(1), message(2), message(3, "chat-a", { created_at: at }), message(4, "chat-a", { created_at: at })];
    await store.saveTranscript("chat-a", rows);
    await store.saveTranscript("chat-b", [message(2, "chat-b")]);
    const first = await store.loadTranscriptBefore("chat-a", rows[3], 2);
    assert.deepEqual(first, [rows[1], rows[2]]);
    assert.deepEqual(await store.loadTranscriptBefore("chat-a", first[0], 2), [rows[0]]);
    await store.removeTranscriptMessages("chat-a", [rows[1].id]);
    assert.deepEqual(await store.loadTranscriptBefore("chat-a", rows[3], 3), [rows[0], rows[2]]);
    assert.deepEqual(await store.loadTranscriptBefore("chat-a", { id: "bad", created_at: "bad" }), []);
  } finally { fixture.raw.close(); }
});
