const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PNG } = require('pngjs');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('native tab controls use bundled web silhouettes and independent selected states', () => {
  const layout = read('app/(tabs)/_layout.tsx');
  const icons = read('lib/nativeTabIcons.ts');
  assert.match(layout, /<NativeTabs/);
  /* The focused icon follows the palette: `nativeTabIcons()` swaps in the
     baked Whisper ramp for every palette but mono (lib/nativeTabIcons.ts). */
  assert.match(layout, /const icons = nativeTabIcons\(\)/);
  assert.match(layout, /src=\{icons\[item.name\]\}/);
  assert.match(layout, /renderingMode="template"/);
  assert.doesNotMatch(layout, /<Tabs\b|sf=\{/);
  for (const name of ['home','discover','inbox','whispers','profile']) {
    for (const state of ['off','on']) {
      const file = `${name}-${state}`;
      assert.ok(icons.includes(`${file}.png`));
      assert.ok(fs.existsSync(path.join(root, `assets/tab-icons/source/${file}.svg`)));
      for (const scale of [1,2,3]) {
        const png = PNG.sync.read(fs.readFileSync(path.join(root, `assets/tab-icons/${file}${scale === 1 ? '' : `@${scale}x`}.png`)));
        assert.equal(png.width, 22 * scale);
        assert.equal(png.height, 22 * scale);
        assert.ok(png.data.some((v, index) => index % 4 === 3 && v > 0), `${file} is not blank`);
      }
    }
  }
  assert.match(icons, /notifications:.*whispers-off\.png.*whispers-on\.png/);
  assert.notDeepEqual(fs.readFileSync(path.join(root, 'assets/tab-icons/whispers-off.png')), fs.readFileSync(path.join(root, 'assets/tab-icons/whispers-on.png')));
});

test('the focused icon carries the baked Whisper ramp everywhere but mono', () => {
  const icons = read('lib/nativeTabIcons.ts');
  assert.match(icons, /export function nativeTabIcons\(paletteId: string = PALETTE_ID\)/);
  assert.match(icons, /paletteId === "mono" \? NATIVE_TAB_ICONS : NATIVE_TAB_ICONS_GRADIENT/);
  for (const name of ['home', 'discover', 'inbox', 'whispers', 'profile']) {
    const file = `${name}-on-gradient`;
    assert.ok(icons.includes(`${file}.png`), `the ramp is wired for ${name}`);
    assert.ok(fs.existsSync(path.join(root, `assets/tab-icons/source/${name}-on.svg`)));
    for (const scale of [1, 2, 3]) {
      const png = PNG.sync.read(fs.readFileSync(path.join(root, `assets/tab-icons/${file}${scale === 1 ? '' : `@${scale}x`}.png`)));
      assert.equal(png.width, 22 * scale);
      assert.equal(png.height, 22 * scale);
      /* The ramp, not a recolour: at least three distinct opaque hues ride
         the diagonal (cyan -> blue -> violet, the brand gradient). */
      const hues = new Set();
      for (let index = 0; index < png.data.length; index += 4) {
        const [r, g, b, a] = png.data.slice(index, index + 4);
        if (a > 200) hues.add(`${Math.round(r / 32)}-${Math.round(g / 32)}-${Math.round(b / 32)}`);
      }
      assert.ok(hues.size >= 3, `${file}@${scale} carries a gradient, got ${hues.size} hue buckets`);
    }
  }
});
