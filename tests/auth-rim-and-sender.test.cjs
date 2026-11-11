const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const React = require('react');
const Renderer = require('react-test-renderer');
const { renderToStaticMarkup } = require('react-dom/server');
const load = require('../whisper-native/tests/helpers/load-tsx.cjs');
const file = p => path.join(__dirname, '..', p);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const tick = () => new Promise(resolve => setImmediate(resolve));

function senderHarness({ user = null, ownUsername = null, failed = false, profileRead } = {}) {
  const state = { user, ownUsername, failed, reads: [] }; let onAuth;
  const client = {
    auth: {
      getSession: async () => ({ data: { session: state.user ? { user: { id: state.user } } : null } }),
      onAuthStateChange(callback) { onAuth = callback; return { data: { subscription: { unsubscribe() {} } } }; },
    },
    from(table) { const q = { select(columns) { state.reads.push({ table, columns }); return q; }, eq(key, value) { state.reads.at(-1).filter = [key, value]; return q; }, maybeSingle: async () => profileRead ? profileRead() : ({ data: { username: state.ownUsername }, error: state.failed ? new Error('offline') : null }) }; return q; },
  };
  const { usePublicWhisperSender } = load(file('lib/usePublicWhisperSender.ts'), { react: React, '@/lib/supabase/client': { supabase: client } });
  function Gate({ username }) { return React.createElement('gate', { value: usePublicWhisperSender(username) }); }
  return { state, Gate, change() { onAuth(); } };
}

test('the sender gate blocks the signed-in owner, checks only their own row and allows guests/other senders', async () => {
  for (const scenario of [
    { user: 'owner-id', ownUsername: 'MFoniso', expected: 'self' },
    { user: 'other-id', ownUsername: 'someone_else', expected: 'ready' },
    { expected: 'ready' },
    { user: 'owner-id', ownUsername: 'mfoniso', failed: true, expected: 'unavailable' },
  ]) {
    const h = senderHarness(scenario); let view;
    try {
      await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Gate, { username: 'mfoniso' })); await tick(); });
      assert.equal(view.root.findByType('gate').props.value, scenario.expected);
      for (const read of h.state.reads) { assert.equal(read.columns, 'username'); assert.deepEqual(read.filter, ['id', scenario.user]); }
    } finally { if (view) await Renderer.act(async () => view.unmount()); }
  }
});

test('an auth change invalidates a stale owner lookup before it can update the gate', async () => {
  let resolve;
  const h = senderHarness({ user: 'owner', profileRead: () => new Promise(done => { resolve = done; }) }); let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Gate, { username: 'mfoniso' })); await tick(); });
    assert.equal(view.root.findByType('gate').props.value, 'checking');
    await Renderer.act(async () => { h.state.user = null; h.change(); await tick(); });
    assert.equal(view.root.findByType('gate').props.value, 'ready');
    await Renderer.act(async () => { resolve({ data: { username: 'mfoniso' } }); await tick(); });
    assert.equal(view.root.findByType('gate').props.value, 'ready');
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

function rimHarness() {
  const state = { focused: true, reduced: false, starts: 0, stops: 0, listeners: new Set(), configs: [] };
  class Value { constructor(value) { this.value = value; } interpolate() { return '0deg'; } setValue(value) { this.value = value; } stopAnimation(callback) { callback?.(this.value); } }
  const animation = config => ({ start() { state.starts++; }, stop() { state.stops++; } });
  const RN = {
    View: 'View', StyleSheet: { create: value => value, absoluteFill: {} }, Easing: { linear: value => value },
    Animated: { Value, View: 'AnimatedView', timing(value, config) { state.configs.push(config); return animation(config); }, loop: animation },
    AppState: { currentState: 'active', addEventListener(_, callback) { state.listeners.add(callback); return { remove() { state.listeners.delete(callback); } }; } },
  };
  const { EdgeGlow } = load(file('whisper-native/components/ui/EdgeGlow.tsx'), {
    react: React, 'react-native': RN, 'expo-linear-gradient': { LinearGradient: 'Gradient' }, 'expo-router': { useFocusEffect: callback => React.useEffect(() => state.focused ? callback() : undefined, [callback, state.focused]) },
    '@/lib/theme': { BRAND_GRADIENT: ['#22D3EE', '#3B82F6', '#A855F7'], GLASS: { tint: 'dark', card: { border: '#333' } }, useStyles: make => make() },
    './tokens': { AUTH: { radius: 24, rimBackdrop: '#111', glowThickness: 1, glowDuration: 4000 } }, './useReducedMotion': { useReducedMotion: () => state.reduced },
  });
  return { EdgeGlow, state };
}

test('native rims animate only when opted in and stop on blur, background and unmount', async () => {
  const h = rimHarness(); let view;
  const element = () => React.createElement(h.EdgeGlow, { animated: true }, React.createElement('content'));
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.EdgeGlow, {}, React.createElement('content'))); });
    assert.equal(h.state.starts, 0); assert.equal(h.state.listeners.size, 0);
    await Renderer.act(async () => view.update(element()));
    assert.ok(h.state.starts > 0); assert.equal(h.state.listeners.size, 1);
    for (const config of h.state.configs) { assert.equal(config.useNativeDriver, true); assert.equal(config.isInteraction, false); }
    const stopped = h.state.stops;
    await Renderer.act(async () => { h.state.focused = false; view.update(element()); });
    assert.ok(h.state.stops > stopped); assert.equal(h.state.listeners.size, 0);
    await Renderer.act(async () => { h.state.focused = true; view.update(element()); });
    const beforeBackground = h.state.stops;
    for (const listener of h.state.listeners) listener('background');
    assert.ok(h.state.stops > beforeBackground);
    await Renderer.act(async () => { h.state.reduced = true; view.update(element()); });
    assert.equal(h.state.listeners.size, 0);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
  assert.equal(h.state.listeners.size, 0);
});

test('the public page reuses the full word wall without the removed text or feed messaging CTA', () => {
  const vocabulary = load(file('lib/whisperWords.ts'), {});
  const wall = load(file('components/auth/AuthWordWall.tsx'), { '@/lib/whisperWords': vocabulary }).default;
  const Page = load(file('app/u/[username]/ClientPage.tsx'), {
    '@/components/auth/AuthWordWall': { __esModule: true, default: wall },
    '@/components/profile/SendWhisperSheet': { __esModule: true, default: () => React.createElement('form') },
  }).default;
  const html = renderToStaticMarkup(React.createElement(Page, { username: 'mfoniso', hasAvatar: false }));
  assert.equal((html.match(/class="auth-words-row"/g) || []).length, 5);
  assert.ok(html.includes('public-whisper-card'));
  assert.ok(!html.includes('Private replies'));
  const web = fs.readFileSync(file('components/feed/FeedPostCard.tsx'), 'utf8');
  const native = fs.readFileSync(file('whisper-native/components/feed/FeedCard.tsx'), 'utf8');
  for (const source of [web, native]) { assert.ok(!source.includes('Message me')); assert.ok(!source.includes('openSend')); }
});
