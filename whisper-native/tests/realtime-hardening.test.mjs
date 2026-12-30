import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStripped } from './helpers/load-stripped.mjs';

const url = n => new URL(`../lib/${n}.ts`, import.meta.url);
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
function clock() {
  let now = 10000, id = 0; const tasks = new Map();
  return {
    get now() { return now; },
    setTimeout: (fn, ms) => { tasks.set(++id, { fn, at: now + ms }); return id; },
    clearTimeout: id => tasks.delete(id),
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const first = [...tasks].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!first) break;
        now = first[1].at; tasks.delete(first[0]); first[1].fn();
      }
      now = until;
    },
  };
}
const msg = (id, extra = {}) => ({ id, created_at: '2026-10-31T10:00:00Z', sender_id: 'peer', conversation_id: 'c', content: id, ...extra });

function busHarness() {
  const c = clock(), channels = [], removals = [], reconnect = [], foreground = [];
  const supabase = {
    channel: (topic, opts) => {
      const handlers = [];
      const channel = {
        topic, opts, state: 'joining',
        on(type, filter, fn) { handlers.push({ type, filter, fn }); return this; },
        subscribe(fn) { this.ready = fn; return this; },
        emit(type, event, payload) { for (const h of handlers) if (h.type === type && (h.filter.event === event || h.filter.event === '*')) h.fn(payload); },
      };
      channels.push(channel); return channel;
    },
    removeChannel: channel => { removals.push(channel); return Promise.resolve('ok'); },
    realtime: { connect() {} },
  };
  const api = loadStripped(url('inboxLive'),
    { './supabase': { supabase }, './net': { isOnline: () => true, onReconnect: fn => { reconnect.push(fn); return () => {}; }, onForeground: fn => { foreground.push(fn); return () => {}; } } },
    ['subscribeInboxLive', 'publishCommittedMessage'],
    { ...c, Date: class extends Date { static now() { return c.now; } } });
  return { c, api, channels, removals, resume: () => foreground.forEach(fn => fn()) };
}

test('WAL fallback: absent while private joins promptly, torn down when private recovers', async () => {
  const h = busHarness(); let ready = 0;
  const stop = h.api.subscribeInboxLive('me', () => {}, () => ready++);
  assert.equal(h.channels.length, 1);
  h.channels[0].state = 'joined'; h.channels[0].ready('SUBSCRIBED');
  h.c.advance(60_000);
  assert.equal(h.channels.length, 1, 'no WAL subscription once the private topic is healthy');
  assert.equal(ready, 1);
  stop(); h.c.advance(300); await tick();

  const h2 = busHarness();
  const stop2 = h2.api.subscribeInboxLive('me', () => {});
  h2.channels[0].state = 'errored'; h2.channels[0].ready('CHANNEL_ERROR');
  assert.equal(h2.channels.length, 2, 'private error subscribes the WAL fallback immediately, not after 5s');
  assert.equal(h2.channels[1].topic, 'inbox-wal:me');
  h2.c.advance(500); await tick(); // private repair creates a fresh private channel
  const repaired = h2.channels.at(-1);
  assert.equal(repaired.topic, 'inbox:me');
  repaired.state = 'joined'; repaired.ready('SUBSCRIBED');
  await tick();
  assert.ok(h2.removals.includes(h2.channels[1]), 'WAL fallback is torn down once private is healthy');
  stop2(); h2.c.advance(300); await tick();
});

test('ready: late listeners on a healthy scope get no synchronous ready; rejoins are rate-limited with trailing delivery', async () => {
  const h = busHarness(); let ready = 0, lateReady = 0;
  const stop = h.api.subscribeInboxLive('me', () => {}, () => ready++);
  h.channels[0].state = 'joined'; h.channels[0].ready('SUBSCRIBED');
  h.c.advance(100); assert.equal(ready, 1);
  const stopLate = h.api.subscribeInboxLive('me', () => {}, () => lateReady++);
  assert.equal(lateReady, 0, 'late listener must not trigger a synchronous reload storm');
  h.channels[0].ready('SUBSCRIBED'); // duplicate SUBSCRIBED is not a rejoin
  h.c.advance(100); assert.equal(ready, 1);
  // Foreground catch-ups inside the 3s floor coalesce into one trailing ready.
  h.resume(); h.resume(); h.resume();
  h.c.advance(100); assert.equal(ready, 1, 'min interval between ready notifications');
  h.c.advance(3_000); assert.equal(ready, 2, 'trailing delivery, not dropped');
  assert.equal(lateReady, 1);
  stop(); stopLate(); h.c.advance(300); await tick();
});

test('dedupe: DELETE is id-only across transports; UPDATE signs edited_at and mutable fields', async () => {
  const h = busHarness(), events = [];
  const stop = h.api.subscribeInboxLive('me', e => events.push(e));
  h.c.advance(5_000); // WAL fallback joins the scope
  const row = msg('one');
  h.channels[0].emit('broadcast', 'DELETE', { payload: { operation: 'DELETE', old_record: row } });
  h.channels[1].emit('postgres_changes', 'DELETE', { eventType: 'DELETE', new: {}, old: { id: 'one' } });
  assert.equal(events.length, 1, 'full-row and id-only deletes are the same event');
  const send = extra => h.channels[0].emit('broadcast', 'UPDATE', { payload: { operation: 'UPDATE', record: { ...row, ...extra } } });
  send({ edited_at: 't1' }); send({ edited_at: 't1' }); send({ edited_at: 't2' });
  send({ edited_at: 't2', media_kind: 'photo' }); send({ edited_at: 't2', media_kind: 'photo' });
  assert.equal(events.length, 4, 'edited_at-only and media_kind-only edits dispatch; exact duplicates do not');
  stop(); h.c.advance(300); await tick();
});

test('per-channel attempts: a flapping fallback does not inflate the private backoff', async () => {
  const h = busHarness();
  const stop = h.api.subscribeInboxLive('me', () => {});
  h.c.advance(5_000); // WAL created
  const wal = h.channels[1];
  wal.state = 'errored'; wal.ready('CHANNEL_ERROR'); // fallback attempt 1 -> 500ms
  h.c.advance(500); await tick(); // fallback repaired
  const wal2 = h.channels.at(-1); assert.equal(wal2.topic, 'inbox-wal:me');
  wal2.state = 'errored'; wal2.ready('CHANNEL_ERROR'); // fallback attempt 2 -> 1000ms
  // Private fails now: its first retry is still 500ms, unaffected by WAL attempts.
  h.channels[0].state = 'errored'; h.channels[0].ready('CHANNEL_ERROR');
  const before = h.channels.length;
  h.c.advance(500); await tick();
  assert.ok(h.channels.slice(before).some(ch => ch.topic === 'inbox:me'), 'private repaired after its own 500ms');
  stop(); h.c.advance(300); await tick();
});

const reducer = loadStripped(url('inboxLiveCore'), {}, ['applyInboxEvent']);
const snapshot = () => ({ rows: [{ id: 'c', last_message_at: '2026-10-31T10:00:00Z' }], previews: { c: msg('newest') }, unread: { c: 2 } });

test('inbox unread: DELETE of a non-preview unread decrements; read/own deletes and id-only deletes do not guess', () => {
  const del = old => reducer.applyInboxEvent(snapshot(), { eventType: 'DELETE', new: {}, old }, 'me', null);
  const unread = del({ id: 'older', conversation_id: 'c', sender_id: 'peer', read_at: null });
  assert.equal(unread.snapshot.unread.c, 1); assert.equal(unread.changed, true); assert.equal(unread.reload, false);
  assert.equal(del({ id: 'older', conversation_id: 'c', sender_id: 'peer', read_at: 't' }).snapshot.unread.c, 2);
  assert.equal(del({ id: 'older', conversation_id: 'c', sender_id: 'me', read_at: null }).snapshot.unread.c, 2);
  const idOnly = del({ id: 'older', conversation_id: 'c' });
  assert.equal(idOnly.snapshot.unread.c, 2); assert.equal(idOnly.reload, true, 'id-only old row asks for a scoped refresh');
  const preview = del({ id: 'newest', conversation_id: 'c', sender_id: 'peer', read_at: null });
  assert.equal(preview.snapshot.unread.c, 1); assert.equal(preview.reload, true);
});

test('inbox unread: INSERT already read does not raise the badge', () => {
  const insert = row => reducer.applyInboxEvent(snapshot(), { eventType: 'INSERT', new: row, old: {} }, 'me', null);
  assert.equal(insert(msg('next', { created_at: '2026-10-31T11:00:00Z', read_at: 't' })).snapshot.unread.c, 2);
  assert.equal(insert(msg('next', { created_at: '2026-10-31T11:00:00Z' })).snapshot.unread.c, 3);
});

test('receipts: a failed flush reschedules itself with backoff and resets after success', async () => {
  const c = clock(), calls = [];
  let failuresLeft = 2;
  const api = loadStripped(url('messageReceipts'),
    { './supabase': { supabase: { rpc: (_, args) => { calls.push(args); return Promise.resolve({ error: failuresLeft-- > 0 ? { code: '503' } : null }); } } },
      './net': { isOnline: () => true, onForeground: () => {}, onReconnect: () => {} } },
    ['queueDelivered', 'clearMessageReceipts'], c);
  api.queueDelivered(['a']);
  c.advance(90); await tick(); assert.equal(calls.length, 1);
  c.advance(999); await tick(); assert.equal(calls.length, 1, 'first retry waits the 1s backoff');
  c.advance(1); await tick(); assert.equal(calls.length, 2);
  c.advance(1_999); await tick(); assert.equal(calls.length, 2, 'second retry waits 2s');
  c.advance(1); await tick(); assert.equal(calls.length, 3, 'third attempt succeeds without foreground/reconnect');
  api.queueDelivered(['b']);
  c.advance(90); await tick(); assert.equal(calls.length, 4, 'backoff reset after success');
});

test('feed reconnect paging: pages past a full page until overlap or the bound, deduped', async () => {
  const mocks = Object.fromEntries(
    ['../../shared/boundedReadCache', './offlineCache', './authTimeout', './errors', './net', './feedSearchCore',
     './feedSearchFilters', './feedRanking', './feedRows', './supabase', './publicUrls', './feedLikes',
     './feedVisibilityCore', './verified'].map(k => [k, {}]));
  mocks['../../shared/boundedReadCache'] = { createBoundedReadCache: () => ({}) };
  const { fetchAllNewerPosts } = loadStripped(url('feed'), mocks, ['fetchAllNewerPosts']);
  const page = (start, n) => Array.from({ length: n }, (_, i) => ({ id: `p${start + i}` }));
  const offsets = [];
  const fetchPage = async (_q, _since, limit, offset) => {
    offsets.push(offset);
    if (offset === 0) return page(0, limit);
    if (offset === 50) return [...page(49, 1), ...page(50, 48), { id: 'known' }]; // full, overlaps screen
    return page(200, limit);
  };
  const rows = await fetchAllNewerPosts({}, '2026-10-31T10:00:00Z', new Set(['known']), 50, 10, fetchPage);
  assert.deepEqual(offsets, [0, 50], 'stops at the overlapping page');
  assert.equal(rows.length, 98); assert.equal(new Set(rows.map(r => r.id)).size, 98);
  let pages = 0;
  const bounded = await fetchAllNewerPosts({}, 't', new Set(), 2, 3, async (_q, _s, limit, offset) => { pages++; return page(offset, limit); });
  assert.equal(pages, 3); assert.equal(bounded.length, 6, 'bounded even if every page is full and fresh');
  const short = await fetchAllNewerPosts({}, 't', new Set(), 50, 10, async () => page(0, 3));
  assert.equal(short.length, 3);
});

test('presence untracks on background and re-tracks on active; call signaling is private on both paths', () => {
  const presence = read('../lib/presence.ts');
  assert.match(presence, /state === "background"[\s\S]{0,300}channel\.untrack\(\)/);
  assert.match(presence, /if \(!this\.tracked\) void this\.retrack\(this\.channel, this\.userId\)/);
  const signaling = read('../lib/calls/signaling.ts');
  assert.equal((signaling.match(/config: \{ private: true \}/g) || []).length, 2,
    'subscribe() and broadcast() must both mint private channels');
  assert.doesNotMatch(signaling, /\.channel\(`whisper-call:\$\{conversationId\}`\)/);
});

test('announcements and verified intervals are foreground-gated; delivered acks queue from root sync', () => {
  const announcements = read('../lib/announcements.ts');
  assert.match(announcements, /armForegroundInterval\(/);
  assert.doesNotMatch(announcements, /setInterval\(/);
  const verified = read('../lib/verified.ts');
  assert.equal((verified.match(/armForegroundInterval\(/g) || []).length, 2);
  assert.doesNotMatch(verified, /setInterval\(/);
  const runtime = read('../components/LocalFirstRuntime.tsx');
  assert.match(runtime, /subscribeInboxLive\(userId, \(event\) => \{[\s\S]{0,400}queueDelivered\(\[message\.id\]\)/);
});
