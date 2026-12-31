import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const React = require('react'), Renderer = require('react-test-renderer');
const load = require('./helpers/load-tsx.cjs');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
function fixture() {
  return load(new URL('../components/ProfileShareStory.tsx', import.meta.url).pathname, {
    'react-native': { View: 'View', Text: 'Text', StyleSheet: { absoluteFill: {} } },
    'expo-image': { Image: 'Photo' }, 'expo-linear-gradient': { LinearGradient: 'Gradient' },
    'react-native-svg': { __esModule: true, default: 'Svg', Path: 'Path' },
  }).ProfileShareStory;
}
test('a native story waits for both decoded images, scales to 9:16 and never reuses readiness for a different photo', async () => {
  const Story = fixture(); let tree, ready = 0; const onReady = () => ready++;
  try {
    await Renderer.act(async () => { tree = Renderer.create(React.createElement(Story, { width: 270, avatarUrl: 'https://cdn/photo-one.jpg', onReady })); });
    assert.equal(tree.root.findAllByType('Photo').length, 2); assert.equal(ready, 0);
    const photos = tree.root.findAllByType('Photo');
    await Renderer.act(async () => photos[0].props.onLoad()); assert.equal(ready, 0);
    await Renderer.act(async () => photos[1].props.onLoad()); assert.equal(ready, 1);
    assert.equal(tree.root.findAllByType('View')[0].props.style.height, 480);
    assert.equal(tree.root.findAllByType('Svg').length, 4); /* + brand wordmark vector */
    await Renderer.act(async () => tree.update(React.createElement(Story, { width: 270, avatarUrl: 'https://cdn/photo-two.jpg', onReady })));
    assert.equal(ready, 1);
    await Renderer.act(async () => tree.root.findAllByType('Photo')[0].props.onLoad()); assert.equal(ready, 1);
    await Renderer.act(async () => tree.root.findAllByType('Photo')[1].props.onLoad()); assert.equal(ready, 2);
  } finally { if (tree) await Renderer.act(async () => tree.unmount()); }
});
test('an unavailable profile image falls back to the branded invitation instead of blocking sharing forever', async () => {
  const Story = fixture(); let tree, ready = 0;
  try {
    await Renderer.act(async () => { tree = Renderer.create(React.createElement(Story, { width: 270, avatarUrl: 'https://cdn/missing.jpg', onReady: () => ready++ })); });
    await Renderer.act(async () => tree.root.findAllByType('Photo')[0].props.onError());
    assert.equal(ready, 1); assert.equal(tree.root.findAllByType('Photo').length, 0);
    assert.ok(tree.root.findAllByType('Svg').length >= 1); /* brand wordmark vector, not plain text */
  } finally { if (tree) await Renderer.act(async () => tree.unmount()); }
});
test('the web portrait preparation makes just two small rasterizations and drops an old photo after a source change', async () => {
  const originalImage = globalThis.Image, originalDocument = globalThis.document;
  const images = [], canvases = [];
  globalThis.Image = class { naturalWidth = 1200; naturalHeight = 900; constructor() { images.push(this); } };
  globalThis.document = { createElement: () => {
    const canvas = { width: 0, height: 0, getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,photo' };
    canvases.push(canvas); return canvas;
  } };
  const { useSharePortrait } = load(new URL('../../lib/useSharePortrait.ts', import.meta.url).pathname, { react: React });
  let snapshot, tree;
  function Probe({ source }) { snapshot = useSharePortrait(source); return null; }
  try {
    await Renderer.act(async () => { tree = Renderer.create(React.createElement(Probe, { source: 'https://cdn/one' })); });
    assert.equal(snapshot.ready, false);
    await Renderer.act(async () => images[0].onload());
    assert.equal(snapshot.ready, true); assert.ok(snapshot.portrait);
    assert.deepEqual(canvases.map(c => [c.width, c.height]), [[224,224],[240,427]]);
    await Renderer.act(async () => tree.update(React.createElement(Probe, { source: 'https://cdn/two' })));
    assert.equal(snapshot.ready, false); assert.equal(snapshot.portrait, null); assert.equal(images[0].onload, null);
    await Renderer.act(async () => images[1].onerror()); assert.equal(snapshot.ready, true); assert.equal(snapshot.portrait, null);
  } finally {
    if (tree) await Renderer.act(async () => tree.unmount());
    globalThis.Image = originalImage; globalThis.document = originalDocument;
  }
});
