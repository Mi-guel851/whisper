const test = require("node:test"),
  assert = require("node:assert/strict");
const createHost = require("./helpers/local-first-host.cjs");

const A = "11111111-1111-4111-a111-111111111111";
const peer = (i) => `22222222-2222-4222-a222-${String(i).padStart(12, "0")}`;
const convId = (i) => `33333333-3333-4333-a333-${String(i).padStart(12, "0")}`;
const stamp = (i) => `2026-12-${String(10 + i).padStart(2, "0")}T12:00:00Z`;
const conversation = (i) => ({
  id: convId(i),
  user_a: A,
  user_b: peer(i),
  last_message_at: stamp(i),
  last_message_sender_id: peer(i),
  user_a_last_read_at: null,
  user_b_last_read_at: null,
});

test("local inbox window keyset-pages without duplicates and delta saves notify scoped", async () => {
  const h = createHost();
  try {
    const account = h.load("lib/localFirst/account.ts");
    const Module = require("node:module");
    const aPath = require.resolve("../lib/localFirst/account.ts"),
      dPath = require.resolve("../lib/localFirst/database.ts");
    require.cache[aPath] = { exports: account };
    const db = h.load("lib/localFirst/database.ts");
    require.cache[dPath] = { exports: db };
    account.setLocalAccount(A);
    const repo = h.load("lib/localFirst/repository.ts");

    const notices = [];
    const stop = db.subscribeLocal(A, (change) => notices.push(change));

    // Twelve conversations, newest = highest index.
    const rows = Array.from({ length: 12 }, (_, i) => conversation(i));
    await repo.saveConversations(A, rows);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].kind, "inbox");
    assert.equal(notices[0].conversationIds.length, 12, "save names exactly the rows it touched");

    // Window paging: 5 + 5 + 2, no duplicates, exhaustion only at the end.
    const seen = [];
    let cursor = null;
    let exhausted = false;
    for (let page = 0; page < 5 && !exhausted; page++) {
      const win = await repo.localInboxWindow(A, { limit: 5, cursor });
      seen.push(...win.inbox.rows.map((r) => r.id));
      cursor = win.nextCursor;
      exhausted = win.exhausted;
      if (page < 2) assert.equal(win.exhausted, false);
    }
    assert.equal(exhausted, true);
    assert.equal(seen.length, 12);
    assert.equal(new Set(seen).size, 12, "keyset pages never repeat a conversation");
    assert.equal(seen[0], convId(11), "newest first");
    assert.equal(seen[11], convId(0), "oldest last");

    // includeIds merges a pinned old row into the first window without
    // moving the cursor.
    const withPinned = await repo.localInboxWindow(A, { limit: 5, includeIds: [convId(0)] });
    assert.equal(withPinned.inbox.rows.length, 6);
    assert.equal(withPinned.inbox.rows[5].id, convId(0));
    assert.equal(withPinned.nextCursor.id, convId(7), "cursor is the window tail, not the pinned row");

    // Scoped read returns exactly the asked conversations.
    const scoped = await repo.localInboxByIds(A, [convId(3), convId(9), convId(99)]);
    assert.deepEqual(scoped.rows.map((r) => r.id), [convId(9), convId(3)]);

    // One-row delta: unread + preview, one scoped notice naming one id.
    notices.length = 0;
    const preview = {
      id: "44444444-4444-4444-a444-000000000001",
      conversation_id: convId(3),
      sender_id: peer(3),
      content: "delta hello",
      created_at: "2026-12-30T12:00:00Z",
      is_view_once: false,
    };
    await repo.saveInboxDelta(A, {
      upserts: [{ id: convId(3), row: { ...conversation(3), last_message_at: preview.created_at }, preview, unread: 7 }],
    });
    assert.equal(notices.length, 1);
    assert.deepEqual(notices[0].conversationIds, [convId(3)]);
    const after = await repo.localInboxByIds(A, [convId(3)]);
    assert.equal(after.unread[convId(3)], 7);
    assert.equal(after.previews[convId(3)].content, "delta hello");

    // Delta delete revokes exactly one conversation.
    notices.length = 0;
    await repo.saveInboxDelta(A, { deletes: [convId(3)] });
    assert.deepEqual(notices[0].conversationIds, [convId(3)]);
    assert.equal((await repo.localInboxByIds(A, [convId(3)])).rows.length, 0);
    assert.equal((await repo.localInboxWindow(A, { limit: 50 })).inbox.rows.length, 11);

    stop();
  } finally {
    h.cleanup?.();
  }
});
