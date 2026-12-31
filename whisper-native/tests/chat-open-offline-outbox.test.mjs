/**
 * CHAT-OPEN / OFFLINE / OUTBOX / LONG-PRESS guards.
 *
 * Pins the fixes for: expiry purge running offline/throttled, transport
 * failures not exhausting the outbox attempt cap, per-conversation FIFO
 * (a stuck entry blocks only its own chat), background outbox flush,
 * immediate press-in prewarm, routine-sync throttling, no LIKE scan after
 * an empty FTS answer, long-press travel budget + reaction prefetch, and
 * the failed count in MessagingStatus.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStripped } from './helpers/load-stripped.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

function timers() {
  let now = 0, id = 0; const jobs = new Map();
  return { setTimeout(fn, delay) { const key = ++id; jobs.set(key, { at: now + delay, fn }); return key; },
    clearTimeout(key) { jobs.delete(key); }, jobs, get now() { return now; } };
}
function appState() {
  const listeners = new Set();
  return { currentState: 'active', addEventListener(_, fn) { listeners.add(fn); return { remove() { listeners.delete(fn); } }; } };
}
const entry = (id, conversationId = 'chat', extra = {}) =>
  ({ id, conversationId, senderId: 'me', content: id, replyToId: null, ...extra });

function outbox({ stored = [] } = {}) {
  const clock = timers(), app = appState();
  let online = true, owner = null;
  const disk = new Map();
  const store = {
    acknowledgeOutboxRow: async (_id, key) => { disk.delete(key); },
    readOutboxRows: async (id) => {
      for (const row of stored) if (row.senderId === id && !disk.has(row.id)) disk.set(row.id, { ...row });
      return [...disk.values()].filter((row) => row.senderId === id);
    },
    writeOutboxRow: async (id, row) => { disk.set(row.id, { ...row }); },
    deleteOutboxRow: async (_id, key) => { disk.delete(key); },
  };
  const api = loadStripped(new URL('../lib/outbox.ts', import.meta.url), {
    './localFirst/outboxStore': store,
    './localFirst/account': { localAccount: () => owner, onLocalAccountChange: () => () => {} },
    react: {}, 'react-native': { AppState: app },
    './observeBridge': { beginObserveTiming: () => 0, recordObserveEvent() {} },
    './net': { beginSync() {}, endSync() {}, isOnline: () => online,
      isTransportError: (error) => /network|offline|timeout/i.test(String(error?.message ?? error)),
      reportUnreachable() { online = false; }, checkConnectionNow() {},
      onReconnect: () => () => {}, onForeground: () => () => {} },
  }, ['loadOutbox', 'setOutboxAccount', 'enqueue', 'flushOutbox', 'getOutbox', 'resumeWaitingOutbox'],
    { ...clock, Date: class extends Date { static now() { return clock.now; } }, TypeError });
  return { ...api, setOutboxAccount: (v) => { owner = v; api.setOutboxAccount(v); },
    clock, setOnline: (v) => { online = v; } };
}

test('transport failures never exhaust the 8-attempt cap', async () => {
  const q = outbox({ stored: [{ ...entry('a'), createdAt: 1, attempts: 7, state: 'waiting' }] });
  q.setOutboxAccount('me'); await q.loadOutbox();
  await q.flushOutbox(async () => ({ ok: false, error: 'Network request failed' }));
  const row = q.getOutbox()[0];
  assert.equal(row.attempts, 7, 'transport failure does not count toward the cap');
  assert.equal(row.error, null, 'still waiting, not failed');
  assert.equal(row.state, 'waiting');
});

test('resumeWaitingOutbox resets the attempt budget of reconnect-waiting rows', async () => {
  const q = outbox({ stored: [
    { ...entry('a'), createdAt: 1, attempts: 6, state: 'waiting', retryOnReconnect: true, nextAttemptAt: 60000 },
    { ...entry('b', 'other'), createdAt: 2, attempts: 6, state: 'waiting', retryOnReconnect: false, nextAttemptAt: 60000 },
  ] });
  q.setOutboxAccount('me'); await q.loadOutbox();
  await q.resumeWaitingOutbox(); await settle();
  const [a, b] = q.getOutbox();
  assert.equal(a.attempts, 0); assert.equal(a.nextAttemptAt, 0);
  assert.equal(b.attempts, 6, 'server backoff rows keep their budget and delay');
  assert.equal(b.nextAttemptAt, 60000);
});

test('a failed head blocks only its own conversation, other chats keep sending', async () => {
  const q = outbox({ stored: [
    { ...entry('stuck', 'chat-a'), createdAt: 1, attempts: 1, state: 'failed', error: 'Permission denied' },
    { ...entry('behind', 'chat-a'), createdAt: 2, attempts: 0, state: 'pending' },
    { ...entry('free', 'chat-b'), createdAt: 3, attempts: 0, state: 'pending' },
  ] });
  q.setOutboxAccount('me'); await q.loadOutbox();
  const sent = [];
  await q.flushOutbox(async (row) => { sent.push(row.id); return { ok: true, messageId: row.id }; });
  assert.deepEqual(sent, ['free'], 'FIFO holds inside chat-a; chat-b is not blocked');
});

test('a retryable server failure blocks only its conversation; transport stops all', async () => {
  const q = outbox({ stored: [
    { ...entry('limited', 'chat-a'), createdAt: 1, attempts: 0, state: 'pending' },
    { ...entry('behind', 'chat-a'), createdAt: 2, attempts: 0, state: 'pending' },
    { ...entry('free', 'chat-b'), createdAt: 3, attempts: 0, state: 'pending' },
  ] });
  q.setOutboxAccount('me'); await q.loadOutbox();
  const sent = [];
  await q.flushOutbox(async (row) => {
    if (row.id === 'limited') return { ok: false, error: '503 temporarily unavailable', retryable: true };
    sent.push(row.id); return { ok: true, messageId: row.id };
  });
  assert.deepEqual(sent, ['free']);
  assert.equal(q.getOutbox().find((r) => r.id === 'limited').attempts, 1,
    'server-answered retryable failures still count toward the cap');
});

test('expiry purge uses the known clock set offline, throttled and on RPC error', () => {
  const source = read('../lib/chatExpiry.ts');
  assert.match(source, /async function purgeKnownClock/);
  assert.match(source, /purgeExpiredLocalMessages\(userId, \[\.\.\.ids\]\)/);
  const sweep = source.slice(source.indexOf('export async function sweepAndPurgeExpiredChats'));
  assert.equal((sweep.match(/purgeKnownClock\(userId, known\)/g) ?? []).length, 2,
    'throttled and RPC-error paths purge messages, not only call history');
  assert.match(sweep, /hydrateExpiryClock\(userId\)/);
});

test('purge and forgetMedia chunk IN placeholders at 400', () => {
  const repo = read('../lib/localFirst/repository.ts');
  assert.match(repo, /const IN_CHUNK = 400/);
  assert.match(repo, /chunksOf\(\[\.\.\.new Set\(conversationIds\)\]\)/);
  assert.match(repo, /for \(const chunk of chunksOf\(ids\)\)/);
  const media = read('../lib/localFirst/media.ts');
  assert.match(media, /i \+= 400/);
  assert.doesNotMatch(media, /message_id IN \(\$\{placeholders\}\)`,\s*\n\s*messageIds/);
});

test('background task flushes the outbox with an allowBackground sender, unregistered in finally', () => {
  const source = read('../lib/backgroundSync.ts');
  assert.match(source, /registerOutboxSender\(sender, \{ allowBackground: true \}\)/);
  assert.match(source, /await flushOutbox\(sender\)/);
  assert.match(source, /\} finally \{\s*\n\s*unregister\(\);/);
});

test('press-in prewarm is immediate; only the anchor measure keeps its timer', () => {
  const source = read('../screens/InboxScreen.tsx');
  const start = source.indexOf('const premeasureMenuAnchor');
  const body = source.slice(start, source.indexOf('useEffect(() => () => {', start));
  assert.ok(body.indexOf('prewarmConversation') < body.indexOf('setTimeout'),
    'prewarm fires on press-in, before the 48ms anchor timer');
  assert.match(body, /MENU_ANCHOR_PREFETCH_MS/);
});

test('routine sync throttled to 60s and evidence sync capped at 15s via syncCapsCore', () => {
  const source = read('../lib/localFirst/sync.ts');
  const core = read('../lib/localFirst/syncCapsCore.ts');
  assert.match(core, /ROUTINE_SYNC_MIN_INTERVAL_MS = 60_000/);
  assert.match(core, /EVIDENCE_SYNC_MIN_INTERVAL_MS = 15_000/);
  assert.match(source, /syncDecision\(reason, lastSuccessfulSyncAt, Date\.now\(\)\)/);
  assert.match(source, /registerResumeTask\(`private-sync:\$\{owner\}`/);
  assert.match(source, /resume\("subscribed"\)/);
  assert.match(source, /\(reason\) => \{\s*\n\s*resume\(reason\);/);
  assert.match(source, /syncPrivateData\(owner, "push"\)/);
  assert.match(source, /byConversation/, 'revalidation saves are batched per conversation');
});

test('empty FTS result does not fall through to the LIKE scan; conversation search excludes tombstones', () => {
  const source = read('../lib/localFirst/repository.ts');
  assert.equal((source.match(/indexedAnswered = true/g) ?? []).length, 2);
  assert.match(source, /if \(!indexedAnswered\) rows = await scanMessages/);
  assert.match(source, /if \(!indexedAnswered\)\s*\n\s*rows = await db\.getAllAsync<\{ conversation_id: string \}>/);
  const sql = source.slice(source.indexOf('const CONVERSATION_SEARCH_SQL'), source.indexOf('searchConversationIds'));
  assert.match(sql, /NOT EXISTS\(SELECT 1 FROM tombstones/);
});

test('long-press has an explicit travel budget and reactions prefetch at idle on mount', () => {
  const conv = read('../app/conversation.tsx');
  assert.match(conv, /\.maxDistance\(10\)/);
  assert.match(conv, /scheduleIdleTask\(\(\) => prefetchReactionEmojisLazy\(\)\)/);
  const menu = read('../components/chat/MessageActionMenu.tsx');
  assert.match(menu, /const reactionsReady = visible;/);
  assert.doesNotMatch(menu, /setReactionsReady/);
});

test('send releases the draft on tap and restores it if the durable write fails', () => {
  const conv = read('../app/conversation.tsx');
  const start = conv.indexOf('const send = useCallback');
  const body = conv.slice(start, conv.indexOf('Emoji composer', start));
  assert.ok(body.indexOf('setDraft("")') < body.indexOf('await enqueueOutbox'),
    'composer empties before the durable write settles');
  assert.match(body, /if\(!draftRef\.current\)\{draftRef\.current=body;setDraft\(body\);\}/
    , 'failed write restores into an untouched composer');
});

test('MessagingStatus counts failed entries as well as waiting ones', () => {
  const source = read('../components/MessagingStatus.tsx');
  assert.match(source, /const failed = queue\.filter\(\(e\) => e\.error\)\.length/);
  assert.match(source, /failed to send/);
});
