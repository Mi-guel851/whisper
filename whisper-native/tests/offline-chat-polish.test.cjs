const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const load = require('./helpers/load-tsx.cjs');
const file = p => path.resolve(__dirname, '..', p);
const noop = () => {};
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

function styleHarness() {
  const disk = new Map(), preferences = new Map(), revisions = new Map();
  let online = false, owner = 'account-a', rpc = async () => { throw new Error('Unexpected network request'); };
  const storage = { kvGet: k => disk.get(k) ?? null, kvGetAsync: async k => disk.get(k) ?? null, kvSetAsync: async (k, v) => { disk.set(k, v); } };
  const grants = load(file('lib/bubbleEntitlements.ts'), { './storage': storage });
  const styles = load(file('lib/bubbleStyle.ts'), {
    './bubbleEntitlements': grants, './localFirst/account': { localAccount: () => owner },
    './net': { isOnline: () => online, onReconnect: () => noop, isTransportError: e => /network/i.test(e.message) },
    'react-native': {}, './supabase': { supabase: { rpc: (...args) => rpc(...args) } },
    './errors': { safeErrorMessage: v => v },
    './bubblePreference': { bubblePreferenceRevision: o => revisions.get(o) ?? 0, readBubblePreferenceSync: o => preferences.get(o) ?? null,
      saveBubblePreference: async (o, s) => { preferences.set(o, s); revisions.set(o, (revisions.get(o) ?? 0) + 1); } },
  });
  return { grants, styles, disk, preferences, setOnline: v => { online = v; }, setOwner: v => { owner = v; }, setRpc: fn => { rpc = fn; } };
}
const grant = () => ({ current: 'aurora', owned: new Set(['aurora', 'rose', 'ocean']), included: true, expiresAt: new Date(Date.now() + 86400000).toISOString() });

test('offline bubble choices require a confirmed account grant, survive module restart and expire safely', async () => {
  const h = styleHarness();
  // Use real catalogue keys rather than assuming a colour exists.
  const { BUBBLE_STYLES } = load(file('lib/bubbleStyleCore.ts'), {});
  const keys = BUBBLE_STYLES.map(s => s.key), alternate = keys.find(k => k !== 'aurora');
  const saved = grant(); saved.owned = new Set(keys);
  await h.grants.saveBubbleGrant('account-a', saved);
  assert.equal((await h.styles.applyBubbleStyle(alternate, 'account-a')).status, 'applied');
  assert.equal(h.preferences.get('account-a'), alternate);
  assert.equal(await h.grants.pendingBubbleStyle('account-a'), alternate);
  assert.equal((await h.styles.fetchBubbleStyleState('account-a')).current, alternate);
  h.setOwner('account-b');
  assert.equal((await h.styles.applyBubbleStyle(alternate, 'account-b')).status, 'error');
  const restarted = load(file('lib/bubbleEntitlements.ts'), { './storage': { kvGet: k => h.disk.get(k) ?? null, kvGetAsync: async k => h.disk.get(k) ?? null } });
  assert.equal(await restarted.pendingBubbleStyle('account-a'), alternate);
  await h.grants.saveBubbleGrant('account-a', { ...saved, expiresAt: '2000-01-01T00:00:00Z' });
  assert.deepEqual([...((await h.grants.readBubbleGrant('account-a')).owned)], ['aurora']);
});

test('an old style acknowledgement cannot erase a newer offline choice; reconnect drains latest choice', async () => {
  const h = styleHarness();
  const keys = load(file('lib/bubbleStyleCore.ts'), {}).BUBBLE_STYLES.map(s => s.key);
  const [first, second] = keys.filter(k => k !== 'aurora');
  await h.grants.saveBubbleGrant('account-a', { ...grant(), owned: new Set(keys) });
  await h.styles.applyBubbleStyle(first, 'account-a');
  const response = deferred(), calls = [];
  h.setRpc(async (name, args) => { calls.push(args.p_style); if (calls.length === 1) await response.promise; return { data: { style: args.p_style, charged: 0, balance: 100 }, error: null }; });
  h.setOnline(true);
  const sync = h.styles.syncBubbleStyle('account-a');
  await new Promise(r => setImmediate(r));
  await h.styles.applyBubbleStyle(second, 'account-a');
  response.resolve(); await sync;
  assert.deepEqual(calls, [first, second]);
  assert.equal(await h.grants.pendingBubbleStyle('account-a'), null);
  assert.equal(h.preferences.get('account-a'), second);
});

test('badge snapshots keep exact colours offline after restart and reject expired or other-account data', async () => {
  let owner = 'account-a', online = true, calls = 0;
  const disk = new Map();
  const snapshots = load(file('lib/verifiedSnapshot.ts'), { './localFirst/database': {
    getLocalValue: async (o, k, fallback) => disk.get(`${o}:${k}`) ?? fallback,
    setLocalValue: async (o, k, value) => { disk.set(`${o}:${k}`, structuredClone(value)); },
  } });
  const imports = { react: {}, './localFirst/account': { localAccount: () => owner }, './net': { isOnline: () => online }, './verifiedSnapshot': snapshots,
    './supabase': { supabase: {} }, './foregroundInterval': { armForegroundInterval: () => () => {} }, './verification': { fetchVerifiedAuthorBadgeRecords: async () => {
      calls++; return new Map([['peer', { type: 'white', expiresAt: new Date(Date.now() + 60000).toISOString() }]]);
    } } };
  const first = load(file('lib/verified.ts'), imports);
  await first.ensureVerified(['peer']);
  assert.equal(first.verifiedBadgeType('peer'), 'white');
  online = false;
  const restarted = load(file('lib/verified.ts'), imports);
  await restarted.ensureVerified(['peer']);
  assert.equal(restarted.verifiedBadgeType('peer'), 'white'); assert.equal(calls, 1);
  owner = 'account-b'; await restarted.ensureVerified(['peer']);
  assert.equal(restarted.verifiedBadgeType('peer'), null);
  disk.set('account-a:verified-badges:v1', [['peer', { type: 'white', expiresAt: '2000-01-01T00:00:00Z' }]]);
  owner = 'account-a'; await restarted.ensureVerified(['peer']);
  assert.equal(restarted.verifiedBadgeType('peer'), null);
});

test('an authorized cached chat profile opens offline without a Supabase membership query', async () => {
  const React = require('react'), Renderer = require('react-test-renderer');
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  let liveQueries = 0, revoke;
  const host = (type) => function Host(props) { return React.createElement(type, props, props.children); };
  const View = host('View'), Text = host('Text');
  const api = { channel: () => { throw new Error('Unexpected subscription'); }, from: () => { liveQueries++; throw new Error('Unexpected live query'); } };
  const { ChatProfilePage } = load(file('components/chat/ChatProfilePage.tsx'), {
    react: React, 'react-native': { View, Text, ScrollView: View, TextInput: View, StyleSheet: { create: v => v }, Alert: {} },
    'expo-router': { router: {}, useIsFocused: () => true, useLocalSearchParams: () => ({ conversationId: 'chat' }) },
    'expo-linear-gradient': { LinearGradient: View },
    '@/lib/localFirst/repository': { localConversation: async (owner, id) => { assert.equal(owner, 'account-a'); assert.equal(id, 'chat'); return { user_a: owner, user_b: 'peer' }; } },
    '@/lib/localFirst/database': { getLocalValue: async () => ({ friend: true, blockedByMe: false, blockedEither: false, pins: 2 }), subscribeLocal: (_o, fn) => { revoke = fn; return noop; } },
    '@/lib/dms': { fetchConversation: async () => { liveQueries++; throw new Error('Offline'); } },
    '@/lib/net': { isOnline: () => false, onReconnect: () => noop },
    '@/lib/session': { useSession: () => ({ userId: 'account-a', loading: false }) },
    '@/lib/toast': { useToast: () => ({ showToast: noop }) },
    '@/lib/supabase': { supabase: api }, '@/lib/theme': { useStyles: () => ({}), GLASS: {}, COLORS: {}, RADIUS: {} },
    '@/lib/identity': { useAnonName: id => id ? 'Cached peer name' : '' },
    '@/lib/verified': { useVerified: () => true },
    '@/lib/chatProfileIntent': { peekChatProfilePreview: () => null },
    '@/lib/bubbleStyle': { BUBBLE_STYLES: [], watchBubbleStyleState: () => noop },
    '@/lib/reports': { USER_REPORT_REASONS: [] },
    __fallback: id => id.startsWith('@/components/') ? new Proxy({}, { get: (_target, key) => key === '__esModule' ? true : View }) : id.startsWith('@/lib/') ? {} : undefined,
  });
  let view; const original = console.error; console.error = noop;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(ChatProfilePage)); });
    await Renderer.act(async () => { await new Promise(r => setImmediate(r)); });
    const content = JSON.stringify(view.toJSON());
    assert.ok(content.includes('Cached peer name'));
    assert.ok(!content.includes('Loading chat settings'));
    assert.equal(liveQueries, 0);
    assert.equal(typeof revoke, 'function');
  } finally { await Renderer.act(async () => view?.unmount()); console.error = original; }
});

test('many offline name consumers hydrate encrypted profile rows once rather than queueing per-row disk scans', async () => {
  let reads = 0;
  const identity = load(file('lib/identity.ts'), {
    react: {}, './localFirst/account': { localAccount: () => 'account-a' }, './net': { isOnline: () => false },
    './localFirst/database': { withAccountDb: async (_owner, fn) => fn({ getAllAsync: async () => { reads++; return [{ id: 'peer', body: JSON.stringify({ anon_name: 'Saved peer' }) }]; } }) },
    './supabase': { supabase: {} },
  });
  await Promise.all(Array.from({ length: 100 }, () => identity.ensureAnonNames(['peer'])));
  await identity.ensureAnonNames(['peer']);
  assert.equal(reads, 1);
  assert.equal(identity.anonNameFor('peer'), 'Saved peer');
});
