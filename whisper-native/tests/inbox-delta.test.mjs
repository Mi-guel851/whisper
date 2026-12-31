import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStripped } from './helpers/load-stripped.mjs';

const core = loadStripped(
  new URL('../lib/inboxDeltaCore.ts', import.meta.url),
  {},
  [
    'applyInboxDelta', 'mergeInboxPage', 'reconcileInboxWindowRefresh',
    'sortVisibleInboxRows', 'shouldEnterInboxWindow', 'advanceInboxCursor',
    'inboxCursorOf', 'compareInboxCursor', 'isAfterInboxCursor', 'INBOX_PAGE_SIZE',
  ]
);

const row = (id, stamp) => ({
  id, user_a: 'me', user_b: `peer-${id}`,
  user_a_last_read_at: null, user_b_last_read_at: null,
  last_message_at: stamp, last_message_sender_id: `peer-${id}`,
});
const msg = (id, cid, created_at) => ({ id, conversation_id: cid, sender_id: `peer-${cid}`, content: id, created_at });
const snap = (rows, extra = {}) => ({
  rows, previews: {}, unread: {}, locked: [], friendIds: [], ...extra,
});
const ids = (snapshot) => snapshot.rows.map((r) => r.id).join(',');

test('delta upsert reorders by activity and preserves untouched identity', () => {
  const a = row('a', '2026-12-30T10:00:00Z');
  const b = row('b', '2026-12-30T09:00:00Z');
  const c = row('c', '2026-12-30T08:00:00Z');
  const previewA = msg('m-a', 'a', '2026-12-30T10:00:00Z');
  const before = snap([a, b, c], { previews: { a: previewA }, unread: { a: 1, b: 0, c: 2 } });

  const previewC = msg('m-c2', 'c', '2026-12-30T11:00:00Z');
  const { snapshot, changedIds, changed } = core.applyInboxDelta(before, {
    upserts: [{ id: 'c', row: row('c', '2026-12-30T11:00:00Z'), preview: previewC, unread: 3 }],
  });
  assert.equal(changed, true);
  assert.equal(changedIds.join(','), 'c');
  assert.equal(ids(snapshot), 'c,a,b', 'new activity moves the row to the top');
  assert.equal(snapshot.rows[1], a, 'untouched row identity preserved');
  assert.equal(snapshot.rows[2], b);
  assert.equal(snapshot.previews.a, previewA, 'untouched preview identity preserved');
  assert.equal(snapshot.previews.c, previewC);
  assert.equal(snapshot.unread.c, 3);
  assert.equal(snapshot.unread.a, 1);
});

test('a no-op delta returns the original snapshot reference', () => {
  const a = row('a', '2026-12-30T10:00:00Z');
  const preview = msg('m-a', 'a', '2026-12-30T10:00:00Z');
  const before = snap([a], { previews: { a: preview }, unread: { a: 1 } });
  const result = core.applyInboxDelta(before, {
    upserts: [{ id: 'a', row: { ...a }, preview: { ...preview }, unread: 1 }],
  });
  assert.equal(result.changed, false);
  assert.equal(result.snapshot, before);
});

test('unread-only delta keeps the rows array identity; preview null deletes only the preview', () => {
  const a = row('a', '2026-12-30T10:00:00Z');
  const before = snap([a], { previews: { a: msg('m', 'a', '2026-12-30T10:00:00Z') }, unread: { a: 5 } });
  const cleared = core.applyInboxDelta(before, { upserts: [{ id: 'a', unread: 0 }] }).snapshot;
  assert.equal(cleared.rows, before.rows);
  assert.equal(cleared.unread.a, 0);
  const noPreview = core.applyInboxDelta(cleared, { upserts: [{ id: 'a', preview: null }] }).snapshot;
  assert.equal(noPreview.previews.a, undefined);
  assert.equal(ids(noPreview), 'a');
});

test('delete removes row, preview, unread and lock; unknown upsert without a row is ignored', () => {
  const a = row('a', '2026-12-30T10:00:00Z');
  const b = row('b', '2026-12-30T09:00:00Z');
  const before = snap([a, b], {
    previews: { a: msg('m', 'a', '2026-12-30T10:00:00Z') },
    unread: { a: 2, b: 1 }, locked: ['a'],
  });
  const { snapshot } = core.applyInboxDelta(before, {
    deletes: ['a'],
    upserts: [{ id: 'ghost', unread: 9 }],
  });
  assert.equal(ids(snapshot), 'b');
  assert.equal(snapshot.previews.a, undefined);
  assert.equal(snapshot.unread.a, undefined);
  assert.equal(snapshot.locked.length, 0);
  assert.equal(snapshot.rows[0], b);
});

test('a brand-new conversation inserts in activity order', () => {
  const before = snap([row('a', '2026-12-30T10:00:00Z'), row('c', '2026-12-30T08:00:00Z')]);
  const { snapshot } = core.applyInboxDelta(before, {
    upserts: [{ id: 'b', row: row('b', '2026-12-30T09:00:00Z'), unread: 1 }],
  });
  assert.equal(ids(snapshot), 'a,b,c');
});

test('pagination merge dedupes, advances the cursor over duplicates, and reports exhaustion', () => {
  const page1 = [row('a', '2026-12-30T10:00:00Z'), row('b', '2026-12-30T09:00:00Z')];
  let snapshot = snap(page1, { unread: { a: 0, b: 0 } });
  const first = core.advanceInboxCursor(null, page1, 2);
  assert.equal(first.exhausted, false);
  assert.equal(first.cursor.stamp, '2026-12-30T09:00:00Z'); assert.equal(first.cursor.id, 'b');

  // A drifting cursor returns b again plus c: b dedupes, cursor still moves.
  const merged = core.mergeInboxPage(snapshot, {
    rows: [row('b', '2026-12-30T09:00:00Z'), row('c', '2026-12-30T08:00:00Z')],
    unread: { b: 0, c: 4 },
  }, { limit: 2, previousCursor: first.cursor });
  snapshot = merged.snapshot;
  assert.equal(ids(snapshot), 'a,b,c');
  assert.equal(merged.addedIds.join(','), 'c');
  assert.equal(merged.cursor.id, 'c');
  assert.equal(merged.exhausted, false);
  assert.equal(snapshot.unread.c, 4);
  assert.equal(snapshot.rows[1], page1[1], 'duplicate page row keeps live identity');

  const tail = core.mergeInboxPage(snapshot, {
    rows: [row('d', '2026-12-30T07:00:00Z')],
  }, { limit: 2, previousCursor: merged.cursor });
  assert.equal(tail.exhausted, true, 'short page is exhaustion');
  assert.equal(ids(tail.snapshot), 'a,b,c,d');

  const empty = core.advanceInboxCursor(tail.cursor, [], 2);
  assert.equal(empty.cursor, tail.cursor);
  assert.equal(empty.exhausted, true);
});

test('window refresh keeps paged-in rows, drops in-range omissions, and live changes win', () => {
  const a = row('a', '2026-12-30T10:00:00Z');
  const b = row('b', '2026-12-30T09:00:00Z');
  const old = row('old', '2026-12-01T09:00:00Z');
  const live = snap([a, b, old], {
    previews: { old: msg('m-old', 'old', '2026-12-01T09:00:00Z') },
    unread: { a: 1, b: 2, old: 3 },
  });
  // Fresh first page (tail 08:30) omits b at 09:00 — inside the page range,
  // so b was deleted/revoked — and cannot see old beyond the tail.
  const fresh = snap([{ ...a }, row('x', '2026-12-30T08:30:00Z')], { previews: {}, unread: { a: 0, x: 0 } });
  const merged = core.reconcileInboxWindowRefresh(fresh, live, new Set(), { exhausted: false });
  assert.equal(ids(merged), 'a,x,old', 'in-range omission deleted, beyond-page row kept');
  assert.equal(merged.rows[0], a, 'unchanged fresh row reuses live identity');
  assert.equal(merged.rows[2], old);
  assert.equal(merged.unread.old, 3);
  assert.equal(merged.previews.old.id, 'm-old');

  // Exhaustive page: absence is deletion even beyond the old tail.
  const exhaustive = core.reconcileInboxWindowRefresh(fresh, live, new Set(), { exhausted: true });
  assert.equal(ids(exhaustive), 'a,x');

  // A live event during the fetch wins over the stale fresh page.
  const liveNewer = snap([row('a', '2026-12-30T12:00:00Z'), b, old], {
    previews: { a: msg('m-live', 'a', '2026-12-30T12:00:00Z') },
    unread: { a: 7, b: 2, old: 3 },
  });
  const raced = core.reconcileInboxWindowRefresh(fresh, liveNewer, new Set(['a']), { exhausted: false });
  assert.equal(raced.rows[0].last_message_at, '2026-12-30T12:00:00Z');
  assert.equal(raced.previews.a.id, 'm-live');
  assert.equal(raced.unread.a, 7);
});

test('visible order is pinned first, then activity, id-desc on ties', () => {
  const rows = [
    row('a', '2026-12-30T10:00:00Z'),
    row('b', '2026-12-30T12:00:00Z'),
    row('c', '2026-12-30T12:00:00Z'),
    row('pinned-old', '2026-12-01T00:00:00Z'),
  ];
  const sorted = core.sortVisibleInboxRows(rows, new Set(['pinned-old']), (r) => r.last_message_at);
  assert.equal(sorted.map((r) => r.id).join(','), 'pinned-old,c,b,a');
});

test('window entry: present, kept and newly-active rows enter; old touched rows wait for pagination', () => {
  const tail = { stamp: '2026-12-30T08:00:00Z', id: 'tail' };
  assert.equal(core.shouldEnterInboxWindow(row('x', '2026-12-01T00:00:00Z'),
    { present: true, tailCursor: tail }), true);
  assert.equal(core.shouldEnterInboxWindow(row('x', '2026-12-01T00:00:00Z'),
    { present: false, tailCursor: tail, keepIds: new Set(['x']) }), true);
  assert.equal(core.shouldEnterInboxWindow(row('x', '2026-12-30T09:00:00Z'),
    { present: false, tailCursor: tail }), true, 'newer than the tail belongs in the window');
  assert.equal(core.shouldEnterInboxWindow(row('x', '2026-12-01T00:00:00Z'),
    { present: false, tailCursor: tail }), false, 'background-touched old row does not pollute the window');
  assert.equal(core.shouldEnterInboxWindow(row('x', '2026-12-01T00:00:00Z'),
    { present: false, tailCursor: null }), true);
});

test('cursor ordering puts null activity last and breaks ties on id desc', () => {
  const stamped = core.inboxCursorOf(row('a', '2026-12-30T10:00:00Z'));
  const unstamped = core.inboxCursorOf({ ...row('z', null), last_message_at: null });
  assert.equal(unstamped.stamp, '');
  assert.ok(core.compareInboxCursor(stamped, unstamped) < 0);
  assert.ok(core.isAfterInboxCursor({ ...row('z', null), last_message_at: null }, stamped));
  assert.ok(core.compareInboxCursor({ stamp: 's', id: 'b' }, { stamp: 's', id: 'a' }) < 0);
  assert.equal(core.INBOX_PAGE_SIZE, 80);
});

test('the screen pages and deltas instead of enumerating the whole inbox', () => {
  const screen = readFileSync(new URL('../screens/InboxScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /fetchConversationsPage\(userId, \{ limit: INBOX_PAGE_SIZE \}\)/);
  assert.match(screen, /onEndReached=\{\(\) => \{ if \(hasMore && !searchNeedle && !showArchived\) void loadMore\(\); \}\}/);
  assert.match(screen, /saveInboxDelta\(userId, \{\s*upserts: \[\{ id: cid/);
  assert.doesNotMatch(screen, /saveInbox\(userId,result\.snapshot\)/, 'no whole-inbox write per realtime event');
  assert.doesNotMatch(screen, /fetchConversations\(userId\)/, 'no whole-inbox enumeration to paint');
  assert.match(screen, /localInboxWindow\(userId,\{limit\}\)/);
  assert.match(screen, /change\?\.conversationIds/);
  const repo = readFileSync(new URL('../lib/localFirst/repository.ts', import.meta.url), 'utf8');
  assert.match(repo, /export async function saveInboxDelta/);
  assert.match(repo, /export async function localInboxWindow/);
  assert.match(repo, /stamp<\? OR \(stamp=\? AND id<\?\)/, 'local window is keyset-paged');
  const dms = readFileSync(new URL('../lib/dms.ts', import.meta.url), 'utf8');
  assert.match(dms, /inbox_conversations_page/);
  assert.match(dms, /last_message_at\.lt\./, 'table fallback is a keyset cursor, not an offset scan');
});
