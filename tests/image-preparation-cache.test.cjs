const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const load = require('../whisper-native/tests/helpers/load-tsx.cjs');
const policy = require('../shared/feedImagePolicy.ts');

test('photo preparation deduplicates, serializes bitmap work and releases all canvases', async () => {
  const saved = { document: global.document, createImageBitmap: global.createImageBitmap };
  let active = 0, max = 0, decodes = 0;
  const canvases = [];
  global.createImageBitmap = async () => {
    decodes++; active++; max = Math.max(max, active);
    return { width: 4032, height: 3024, close: () => active-- };
  };
  global.document = { createElement: () => {
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage() {}, fillRect() {} }), toDataURL: () => 'data:image/jpeg;base64,AAAA', toBlob: callback => setImmediate(() => callback(new Blob(['compressed'], { type: 'image/jpeg' }))) };
    canvases.push(canvas); return canvas;
  } };
  try {
    const { prepareFeedImage } = load(path.resolve(__dirname, '../lib/imagePreview.ts'), { '@/shared/feedImagePolicy': policy });
    const file = new Blob(['one'], { type: 'image/jpeg' }), second = new Blob(['two'], { type: 'image/png' });
    const first = prepareFeedImage(file);
    assert.equal(prepareFeedImage(file), first);
    const results = await Promise.all([first, prepareFeedImage(second)]);
    assert.equal(decodes, 2); assert.equal(max, 1); assert.equal(active, 0);
    assert.ok(results.every(p => Math.max(p.width, p.height) <= policy.FEED_IMAGE_MAX_EDGE && p.upload.size <= policy.FEED_IMAGE_MAX_BYTES));
    assert.equal((await prepareFeedImage(results[0].upload)).upload, results[0].upload, 'global upload must not encode an already prepared photo again');
    assert.equal(decodes, 2);
    assert.ok(canvases.every(c => c.width === 0 && c.height === 0));
  } finally { global.document = saved.document; global.createImageBitmap = saved.createImageBitmap; }
});

test('legacy thumbnails are static, bounded and never return original bytes', async () => {
  const sharp = require('sharp');
  const { makeFeedThumbnail } = load(path.resolve(__dirname, '../lib/feedThumbnail.ts'), {});
  const original = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#48aaff' } }).png().toBuffer();
  const bytes = Uint8Array.from(original).buffer;
  for (const [variant, width, height] of [['grid', 320, 320], ['feed', 960, 640]]) {
    const output = await makeFeedThumbnail(bytes, variant);
    assert.equal(output.contentType, 'image/webp');
    const meta = await sharp(Buffer.from(output.bytes)).metadata();
    assert.equal(meta.width, width); assert.equal(meta.height, height);
    assert.equal(meta.format, 'webp');
    assert.notDeepEqual(Buffer.from(output.bytes), original);
  }
  assert.equal(await makeFeedThumbnail(new ArrayBuffer(9 * 1024 * 1024), 'feed'), null);
  assert.equal(await makeFeedThumbnail(new ArrayBuffer(3), 'grid'), null);
});
