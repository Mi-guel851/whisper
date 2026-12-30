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
  /* Template silhouettes in both dark themes; the palette reaches them
     through the native tint list (lib/nativeTabIcons.ts). */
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

test('stock container tinting colours both dark themes from the first frame', () => {
  /* The baked-gradient selected icon required disabling Material's container
     tint and tinting idle drawables through a side channel; Home starts
     selected, so its idle tint could never apply and the pure-white template
     showed white-on-white. Both palettes now use the template silhouettes
     and the native tint list (idle colour / brand selected colour). */
  const icons = read('lib/nativeTabIcons.ts');
  assert.doesNotMatch(icons, /require\([^)]*on-gradient/, 'no gradient artwork is wired');
  assert.match(icons, /return NATIVE_TAB_ICONS;/);
  const layout = read('app/(tabs)/_layout.tsx');
  assert.match(layout, /iconColor=\{\{ default: palette\.idle, selected: palette\.selected \}\}/);
  assert.match(layout, /selectedColor=\{palette\.selected\}/);
  const palette = read('lib/nativeTabBar.ts');
  assert.match(palette, /selected: COLORS\.purple/, 'selected is the brand colour (violet dark, white mono)');
  assert.match(palette, /idle: dark \? "rgba\(255,255,255,0\.55\)"/);
  const patch = read('scripts/patch-native-tabs.cjs');
  assert.doesNotMatch(patch, /itemIconTintList = null/, 'the patch must not disable the container tint');
  assert.doesNotMatch(patch, /WHISPER_TAB_GRADIENT_ICON/);
});
