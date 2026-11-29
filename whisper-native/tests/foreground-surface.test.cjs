const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const React = require('react');
const Renderer = require('react-test-renderer');
const load = require('./helpers/load-tsx.cjs');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

test('shared foreground surfaces suspend immediately, defer resume and cancel stale frames', async () => {
  let callback, adds = 0, removes = 0, serial = 0;
  const frames = new Map();
  const raf = global.requestAnimationFrame, caf = global.cancelAnimationFrame;
  global.requestAnimationFrame = fn => { frames.set(++serial, fn); return serial; };
  global.cancelAnimationFrame = id => frames.delete(id);
  const app = { currentState: 'active', addEventListener: (_, fn) => { callback = fn; adds++; return { remove: () => removes++ }; } };
  const { useForegroundSurface } = load(path.resolve(__dirname, '../lib/useForegroundSurface.ts'), { 'react-native': { AppState: app } });
  const emit = state => { app.currentState = state; callback(state); };
  const frame = () => { const tasks = [...frames.values()]; frames.clear(); tasks.forEach(fn => fn()); };
  const Probe = () => React.createElement('surface', { live: useForegroundSurface() });
  let tree;
  try {
    await Renderer.act(async () => { tree = Renderer.create(React.createElement(React.Fragment, null, React.createElement(Probe), React.createElement(Probe))); });
    assert.equal(adds, 1);
    await Renderer.act(async () => emit('background'));
    assert.deepEqual(tree.root.findAllByType('surface').map(n => n.props.live), [false, false]);
    await Renderer.act(async () => emit('active'));
    await Renderer.act(async () => frame());
    assert.equal(tree.root.findAllByType('surface')[0].props.live, false);
    await Renderer.act(async () => emit('background'));
    assert.equal(frames.size, 0, 'background cancels the delayed reattachment');
    await Renderer.act(async () => emit('active'));
    await Renderer.act(async () => frame());
    await Renderer.act(async () => frame());
    assert.deepEqual(tree.root.findAllByType('surface').map(n => n.props.live), [true, true]);
    await Renderer.act(async () => { emit('background'); emit('active'); });
    await Renderer.act(async () => tree.unmount()); tree = null;
    assert.equal(removes, 1);
    assert.equal(frames.size, 0);
  } finally {
    if (tree) await Renderer.act(async () => tree.unmount());
    global.requestAnimationFrame = raf; global.cancelAnimationFrame = caf;
  }
});

test('suspending blur replaces only decoration and keeps the child mounted', async () => {
  let live = true, mounts = 0;
  const { BlurView } = load(path.resolve(__dirname, '../lib/safeBlur.tsx'), {
    'expo-router': { usePathname: () => '/public-feed' },
    './glassBudget': { allowsCardGlass: () => true }, './theme': { COLORS: { surfaceSolid: '#fff' } },
    './useForegroundSurface': { useForegroundSurface: () => live },
    '@/lib/blur': { BLUR_METHOD: 'dimezisBlurViewSdk31Plus' },
    '@/lib/blurTargetContext': { BlurTargetContext: React.createContext({ current: {} }) },
    'react-native': { Platform: { OS: 'android' }, View: 'View', StyleSheet: { flatten: x => x, absoluteFill: {} } },
    '../node_modules/expo-blur/build/BlurView': { __esModule: true, default: 'NativeBlur' },
    '../node_modules/expo-blur/build/BlurTargetView': { __esModule: true, default: 'NativeTarget' },
    '../node_modules/expo-blur/build/BlurView.types': {},
  });
  function Child() { React.useEffect(() => { mounts++; }, []); return React.createElement('Child'); }
  const element = () => React.createElement(BlurView, { allowLiveBlur: true, style: { borderRadius: 20 } }, React.createElement(Child));
  let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(element()); });
    assert.equal(view.root.findAllByType('NativeBlur').length, 1);
    live = false;
    await Renderer.act(async () => view.update(element()));
    assert.equal(view.root.findAllByType('NativeBlur').length, 0);
    assert.equal(mounts, 1);
    live = true;
    await Renderer.act(async () => view.update(element()));
    assert.equal(view.root.findAllByType('NativeBlur').length, 1);
    assert.equal(mounts, 1);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});
