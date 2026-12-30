const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const React = require('react'), Renderer = require('react-test-renderer');
const load = require('./helpers/load-tsx.cjs');
const file = p => path.resolve(__dirname, '..', p);
const noop = () => {};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test('optimistic public posts and replies carry public identity; anonymous rows never do', () => {
  const { optimisticFeedIdentity } = load(file('lib/feedIdentity.ts'), {});
  const profile = { username: 'public_handle', display_name: 'Public Name', avatar_url: 'https://picture' };
  assert.deepEqual(optimisticFeedIdentity(false, profile), { author_username: profile.username, author_display_name: profile.display_name, author_avatar_url: profile.avatar_url });
  assert.deepEqual(optimisticFeedIdentity(true, profile), { author_username: null, author_display_name: null, author_avatar_url: null });
  assert.equal(optimisticFeedIdentity(false, null).author_username, null);
});

function engagement(claim) {
  return load(file('lib/useFeedEngagement.ts'), {
    'expo-router': { useFocusEffect: noop }, './useScreenActive': { useScreenActive: () => () => true },
    '@/lib/session': { useSession: () => ({ session: { access_token: 'authorized-session' } }) },
    '@/lib/toast': { useToast: () => ({ showToast: noop }) },
    '@/lib/feed': { claimFeedPhoto: claim }, '@/lib/errors': { safeErrorMessage: v => v }, '@/lib/feedLocal': {},
    '@/lib/feedIntents': { FEED_LIKE_KIND: 'feed.like', onFeedLikeReconciled: () => noop },
    '@/lib/intentQueue': { getIntents: () => [], hasPendingIntent: () => false, subscribeIntents: () => noop, onIntentRollback: () => noop },
    '@/lib/net': { isOnline: () => true }, '@/lib/haptics': { vibrate: noop }, '@/lib/supabase': { supabase: {} },
    './ownPosts': { subscribeOwnPosts: () => noop },
  });
}
test('authors can open view-once feed photos through the authenticated route, with concurrent claims deduplicated', async () => {
  const held = deferred(); let calls = 0, state, view;
  const hook = engagement(async (id, token) => { calls++; assert.equal(id, 'photo'); assert.equal(token, 'authorized-session'); return held.promise; });
  function Probe() { state = hook.useFeedEngagement('author'); return null; }
  const row = { id: 'photo', author_id: 'author', has_image: true, photo_view_once: true, viewer_image_viewed: false };
  const original = console.error; console.error = noop;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(Probe)); });
    await Renderer.act(async () => state.seed([row], 'author'));
    assert.equal(state.store.get('photo').imageState, 'locked');
    let first, second;
    await Renderer.act(async () => { first = state.openPhoto(row); second = state.openPhoto(row); });
    assert.equal(calls, 1); assert.equal(state.store.get('photo').imageState, 'loading');
    await Renderer.act(async () => { held.resolve({ uri: 'data:image/jpeg;base64,allowed' }); await Promise.all([first, second]); });
    assert.equal(state.store.get('photo').imageState, 'spent'); assert.equal(state.store.get('photo').imageUri, 'data:image/jpeg;base64,allowed');
    await Renderer.act(async () => state.seed([{ ...row, id: 'viewed', author_id: 'someone', viewer_image_viewed: true }], 'author'));
    assert.equal(state.store.get('viewed').imageState, 'spent', 'a viewer receipt stays consumed');
  } finally { await Renderer.act(async () => view?.unmount()); console.error = original; }
});

function photoHarness() {
  const host = name => props => React.createElement(name, props, props.children);
  const View = host('View'), Text = host('Text'); const warms = [];
  const component = load(file('components/feed/PhotoWhisper.tsx'), {
    react: React, 'react-native': { View, Text, StatusBar: View, StyleSheet: { absoluteFill: {}, create: v => v } },
    'expo-image': { Image: { prefetch: async (uri, options) => { warms.push({ uri, options }); } } },
    'react-native-gesture-handler': { GestureHandlerRootView: View, Pressable: View },
    '@/components/SpringPressable': { SpringPressable: host('Pressable') },
    '@/components/SpringModal': { SpringModal: host('Modal'), MotionPresence: View },
    '@/components/TimelineImage': { TimelineImage: host('TimelineImage') },
    '@/components/LoadingImage': { LoadingImage: host('LoadingImage') },
    '@/components/BrandIcon': { BrandIonicons: View }, '@/components/Spinner': { Spinner: View },
    './ZoomablePhoto': { ZoomablePhoto: View }, './PhotoContextMenu': { PhotoContextMenu: View },
    '@/lib/useProtectedImage': { useProtectedImage: () => ({ ready: true }) },
    '@/lib/theme': { useStyles: () => ({}), COLORS: {}, GLASS: {}, FILLS: {}, RADIUS: {} },
    '@/lib/net': { useIsOnline: () => true },
  });
  return { ...component, warms };
}
test('ordinary fullscreen photos show the cached thumbnail while loading the original, without a timed loading gate', async () => {
  const h = photoHarness(); let view; const original = console.error; console.error = noop;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.PhotoWhisper, { postId: 'normal', preview: 'data:image/jpeg;base64,tiny', state: 'locked', isAuthor: false, ordinaryUri: 'https://original', timelineUri: 'https://thumbnail' })); });
    const press = view.root.findAllByType('Pressable').find(n => n.props.accessibilityLabel === 'Open photo');
    await Renderer.act(async () => { press.props.onPressIn(); press.props.onPress({ nativeEvent: { locationX: 5, locationY: 5 } }); });
    const full = view.root.findAllByType('TimelineImage').find(n => n.props.uri === 'https://original');
    assert.ok(full); assert.equal(full.props.preview, 'https://thumbnail'); assert.equal(full.props.cachePolicy, 'memory-disk');
    assert.equal(view.root.findAllByType('LoadingImage').length, 0);
    assert.equal(h.warms[0].uri, 'https://original');
  } finally { await Renderer.act(async () => view?.unmount()); console.error = original; }
});
test('the author fullscreen view keeps protected bytes memory-only and its close button is outside the claim pressable', async () => {
  const h = photoHarness(); let view; const original = console.error; console.error = noop;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.PhotoWhisper, { postId: 'own', preview: null, state: 'spent', isAuthor: true, openUri: 'data:image/jpeg;base64,private', onOpen: noop })); });
    const full = view.root.findByType('TimelineImage'); assert.equal(full.props.cachePolicy, 'memory');
    const close = view.root.findAllByType('Pressable').find(n => n.props.accessibilityLabel === 'Close photo');
    await Renderer.act(async () => close.props.onPress());
    assert.equal(view.root.findAllByType('Modal').length, 0); assert.equal(h.warms.length, 0);
  } finally { await Renderer.act(async () => view?.unmount()); console.error = original; }
});

test('all receipt variants remain at the bottom-right independently of text wrapping', () => {
  const source = require('node:fs').readFileSync(file('app/conversation.tsx'), 'utf8');
  assert.match(source, /const inlineTextMeta = false/);
  assert.match(source, /metaInline: \{[^\n]*alignSelf: "flex-end"/);
  assert.match(source, /metaChip: \{[^}]*alignSelf: "flex-end"/);
  assert.match(source, /metaOverlay: \{[^}]*bottom: 6,[^}]*right: 6/);
});
