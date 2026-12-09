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
  assert.match(layout, /src=\{NATIVE_TAB_ICONS\[item.name\]\}/);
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
