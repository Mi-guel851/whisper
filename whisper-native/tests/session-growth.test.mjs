import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';

const root = new URL('../', import.meta.url).pathname;
function load(path, globals, expose) {
  let source = stripTypeScriptTypes(fs.readFileSync(root + path, 'utf8'));
  source = source.replace(/^import\s[\s\S]*?;\s*$/gm, '').replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|class|let))/g, '');
  const context = vm.createContext({ console, setTimeout, clearTimeout, ...globals });
  vm.runInContext(source + '\n' + expose, context, { filename: path });
  return context;
}

// Execute the actual cache implementation against synchronous storage, as MMKV is.
// The schema marker is read from the source so a cache-version bump (which
// deliberately wipes old snapshots) does not silently break this harness.
const cacheSource = fs.readFileSync(new URL('../lib/offlineCache.ts', import.meta.url), 'utf8');
const schemaVersion = cacheSource.match(/const VERSION = (\d+);/)?.[1];
assert.ok(schemaVersion, 'offlineCache declares a cache schema VERSION');
const disk = new Map([['whisper-cache-schema', schemaVersion]]);
const cache = load('lib/offlineCache.ts', {
  kvGet: k => disk.get(k) ?? null,
  kvGetAsync: async k => disk.get(k) ?? null,
  kvSetAsync: async (k, v) => disk.set(k, v),
  kvDeleteAsync: async k => disk.delete(k),
  kvKeysAsync: async prefix => [...disk.keys()].filter(k => !prefix || k.startsWith(prefix)),
  kvSet: (k, v) => disk.set(k, v),
  kvDelete: k => disk.delete(k),
  kvKeys: prefix => [...disk.keys()].filter(k => !prefix || k.startsWith(prefix)),
  guardJsonSafety: () => undefined,
  isOnline: () => true,
  createSingleFlight: () => (_key, loader) => loader(),
  createReplyCountLedger: () => ({ seed: () => ({}), event: () => null }),
  /* The per-account SQLite tier and the bounded read helper: this harness has no
     native bridge, so the merged cache is the storage path under test. */
  privateSnapshotOwner: () => null,
  readPrivateSnapshot: async () => null,
  writePrivateSnapshot: async () => {},
  deletePrivateSnapshot: async () => {},
  dropPrivateSnapshotPrefix: async () => {},
  archiveWhispers: async () => {},
  withReadDeadline: load => load(),
}, 'globalThis.api = { readCache, writeCache, dropCache, dropAllCaches, cached, sizes: () => ({ memory: memory.size }) };').api;
await cache.readCache('first-miss');
assert.equal(cache.sizes().memory, 0);
await cache.writeCache('entry', { generation: 1 });
await cache.dropCache('entry');
disk.set('whisper-cache:entry', JSON.stringify({ v: Number(schemaVersion), at: Date.now(), data: { generation: 1 } }));
assert.equal((await cache.readCache('entry')).data.generation, 1);
await cache.dropCache('entry');
const resurrected = await cache.readCache('entry');
assert.equal(resurrected, null);
assert.equal(disk.has('whisper-cache:entry'), false);
for (let i = 0; i < 1000; i++) await cache.writeCache('profile:' + i, { body: 'x'.repeat(1024) });
assert.ok(cache.sizes().memory <= 96);
console.log('PASS: cache memory bounded after 1000 resources');
await cache.dropAllCaches();
assert.equal(cache.sizes().memory, 0);
console.log('PASS: deleted cache entries do not return');

// Invoke the real engagement hook with a minimal hook/socket adapter.
const states = [], effects = [], handlers = [];
let queries = 0;
const channel = { on(kind, filter, callback) { handlers.push({ filter, callback }); return this; }, subscribe() { return this; } };
const engagementCore = load('lib/engagementStoreCore.ts', {}, 'globalThis.api = { createEngagementStore };').api;
const engagement = load('lib/useFeedEngagement.ts', {
  createEngagementStore: engagementCore.createEngagementStore,
  useState(initial) { const index = states.length; states.push(typeof initial === 'function' ? initial() : initial); return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }]; },
  useScreenActive: () => () => true, useRef: value => ({ current: value }), useCallback: fn => fn, useMemo: fn => fn(), useEffect: fn => effects.push(fn), useFocusEffect: fn => effects.push(fn),
  useSession: () => ({ session: {} }), useToast: () => ({ showToast() {} }),
  createPendingActions: () => ({}), createReplyCountLedger: () => ({ seed: () => ({}), event: () => null }),
  subscribeOwnPosts: () => () => {}, onIntentRollback: () => () => {}, onFeedLikeReconciled: () => () => {},
  FEED_LIKE_KIND: 'like', subscriptionTopic: s => s,
  subscribeIntents: () => () => {}, getIntents: () => [], pendingFeedLikes: () => [], hasPendingIntent: () => false,
  supabase: { channel: () => channel, removeChannel() {} },
  fetchRepostStates: async () => { queries++; return { counts: {}, mine: new Set() }; },
  areRepostsAvailable: () => true, confirmServerRepost() {},
}, 'globalThis.start = useFeedEngagement;');
engagement.start('viewer');
effects.forEach(fn => fn());
/* No unfiltered global social channel exists any more (2026-12-30): every
   like/repost/reply in the product used to be delivered to every feed
   viewer. The hook must register no postgres_changes handlers at all. */
assert.equal(handlers.length, 0, 'engagement hook opens no realtime channel');
assert.equal(states.length, 1, 'only savesAvailable state remains; engagement lives in the store');
await new Promise(resolve => setImmediate(resolve));
assert.equal(queries, 0);
console.log('PASS: no global social channel; unrelated engagement causes no state or requests');

// Extract and execute the actual Home applyRows callback body, without JSX.
const home = fs.readFileSync(root + 'app/(tabs)/feed.tsx', 'utf8');
const start = home.indexOf('  const applyRows = useCallback(');
const end = home.indexOf('\n\n  useEffect', start);
let applySource = stripTypeScriptTypes(home.slice(start, end)).replace('const applyRows =', 'globalThis.applyRows =');
const postsRef = { current: [] };
const homeContext = vm.createContext({ useCallback: fn => fn, postsRef, PREVIEW_COUNT: 6, setPosts() {} });
vm.runInContext(applySource, homeContext);
for (let i = 0; i < 2000; i++) homeContext.applyRows([{ id: 'p-' + i }], false, true);
assert.equal(postsRef.current.length, 12);
console.log('PASS: Home stays bounded after 2000 live inserts');

// A cached entry's age must advance with wall time. Observe current behavior.
await cache.writeCache('age-test', { ok: true });
await new Promise(resolve => setTimeout(resolve, 25));
assert.ok((await cache.readCache('age-test')).age >= 20);
console.log('PASS: cache age advances');

// Run the real voice-player setup through its unmount/audio-mode race.
const voice = fs.readFileSync(root + 'components/VoiceNotePlayer.tsx', 'utf8');
const voiceStart = voice.indexOf('export function VoiceNotePlayer(');
const voiceEnd = voice.indexOf('  const total =', voiceStart);
let voiceSource = stripTypeScriptTypes(voice.slice(voiceStart, voiceEnd) + '\nreturn { ensureLoaded };\n}');
voiceSource = voiceSource.replace('export function', 'function');
let releaseAudioMode;
let createdPlayers = 0, removedPlayers = 0;
const voiceEffects = [];
const voiceContext = vm.createContext({
  useRef: current => ({ current }), useCallback: fn => fn,
  useState: initial => [initial, () => {}], useEffect: fn => voiceEffects.push(fn),
  useContext: () => null, ChatMediaScopeContext: {}, useVoiceNoteProximity: () => {}, releaseVoicePlayback: () => {}, useVoiceNoteRegistry: () => {}, localAccount: () => null, currentMediaOwner: () => null, isOnline: () => true, isVoicePlaybackCallActive: () => false, localMedia: async () => null,
  useStyles: () => ({}), makeStyles() {},
  setAudioModeAsync: () => new Promise(resolve => { releaseAudioMode = resolve; }),
  createAudioPlayer: () => { createdPlayers++; return { addListener: () => ({ remove() {} }), remove() { removedPlayers++; } }; },
  waitForAudioPlayerLoad: async () => {}, releaseAudioPlayer: () => {},
});
vm.runInContext(voiceSource + '\nglobalThis.start = VoiceNotePlayer;', voiceContext);
const voiceApi = voiceContext.start({ uri: 'test://voice', durationMs: 1000, peaks: null });
const voiceCleanups = voiceEffects.map(fn => fn()).filter(fn => typeof fn === 'function');
const pendingVoice = voiceApi.ensureLoaded();
await Promise.resolve(); await Promise.resolve();
voiceCleanups.forEach(fn => fn());
releaseAudioMode?.();
await pendingVoice;
assert.equal(createdPlayers, 0);
assert.equal(removedPlayers, 0);
console.log('PASS: no native player allocated after unmount');
console.log('All long-session regression checks passed; device profiling is separate.');
