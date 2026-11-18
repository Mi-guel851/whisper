const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), ts = require('typescript');
const root = path.resolve(__dirname, '..'), shared = path.join(root, 'shared');

test('shared source imports stay inside the directory watched by native Metro', () => {
  const visit = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? visit(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
  for (const file of visit(shared).filter(file => /\.[cm]?[jt]sx?$/.test(file))) {
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      const specifier = statement.moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier) || !specifier.text.startsWith('.')) continue;
      const target = path.resolve(path.dirname(file), specifier.text);
      assert.ok(target.startsWith(shared + path.sep), `${path.relative(root, file)} imports outside the shared Metro boundary: ${specifier.text}`);
      assert.ok(['', '.ts', '.tsx', '.js', '.json'].some(ext => fs.existsSync(target + ext)), `Missing shared module: ${target}`);
    }
  }
});
test('the legacy web formatter path re-exports the shared implementation without changing labels', () => {
  require('../whisper-native/tests/helpers/load-tsx.cjs');
  const sharedFormat = require('../shared/messagePreview.ts'), webFormat = require('../lib/messagePreview.ts');
  for (const name of ['messagePreviewText', 'isVoiceNote', 'isPhotoMessage']) assert.equal(webFormat[name], sharedFormat[name]);
  assert.equal(webFormat.messagePreviewText({ media_kind: 'sticker' }), '💟 Sticker');
  assert.equal(webFormat.messagePreviewText({ audio_viewed_at: 'now' }), '🎙️ Voice note');
  assert.equal(webFormat.messagePreviewText({ image_viewed_at: 'now' }), '📷 Photo viewed');
});
test('shared files can resolve Babel helpers from the native dependency tree', () => {
  const config = require('../whisper-native/metro.config.js');
  assert.ok(config.watchFolders.includes(shared));
  assert.ok(config.resolver.nodeModulesPaths.includes(path.join(root, 'whisper-native/node_modules')));
  assert.ok(!config.watchFolders.includes(root), 'do not crawl the entire web app to repair one shared import');
});
