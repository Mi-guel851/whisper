import test from 'node:test';
import assert from 'node:assert/strict';
import { selectBuild, nativeDifferences } from '../scripts/auto-ota-compatibility.mjs';
const base = { id: 'apk', status: 'FINISHED', platform: 'ANDROID', runtimeVersion: '1.3.6', channel: 'production', gitCommitHash: 'a'.repeat(40), createdAt: '2026-11-01T00:00:00Z' };
test('only a successful matching production Android build is selected', () => {
 const good = { ...base, createdAt: '2026-11-02T00:00:00Z' };
 assert.equal(selectBuild([{ ...base, status: 'ERRORED' }, { ...base, channel: 'preview' }, { ...base, runtimeVersion: '1.3.5' }, good], '1.3.6', {}), good);
 assert.throws(() => selectBuild([], '1.3.6', {}), /No successful/);
 assert.throws(() => selectBuild([{ ...base, gitCommitHash: null }], '1.3.6', {}), /no source commit/);
});
test('profile metadata fallback still requires a production channel', () => {
 const build = { ...base, channel: undefined, runtimeVersion: undefined, appVersion: '1.3.6', buildProfile: 'production' };
 assert.equal(selectBuild([build], '1.3.6', { production: { channel: 'production' } }), build);
 assert.throws(() => selectBuild([build], '1.3.6', { production: { channel: 'preview' } }), /No successful/);
});
test('native additions, edits, deletions and configured native assets block OTA', () => {
 for (const path of ['whisper-native/app.json', 'whisper-native/package-lock.json', 'whisper-native/plugins/android/Service.kt', 'whisper-native/modules/new/file.java', 'whisper-native/scripts/apply-native-patches.mjs', 'whisper-native/assets/sounds/whisper_chime.wav']) {
  assert.deepEqual(nativeDifferences({}, { [path]: 'new' }), [path]);
  assert.deepEqual(nativeDifferences({ [path]: 'old' }, {}), [path]);
  assert.deepEqual(nativeDifferences({ [path]: 'old' }, { [path]: 'new' }), [path]);
 }
 assert.deepEqual(nativeDifferences({ 'whisper-native/assets/icon.png': 'old' }, { 'whisper-native/assets/icon.png': 'new' }, ['whisper-native/assets/icon.png']), ['whisper-native/assets/icon.png']);
});
test('JS screens, shared logic and ordinary UI assets can update without native changes', () => {
 const changes = Object.fromEntries(['whisper-native/app/conversation.tsx', 'whisper-native/components/Button.tsx', 'shared/inboxPreview.ts', 'whisper-native/assets/emoji/love.json', 'whisper-native/metro.config.js'].map(p => [p, 'new']));
 assert.deepEqual(nativeDifferences({}, changes), []);
 assert.deepEqual(nativeDifferences({ 'whisper-native/app.json': 'same' }, { 'whisper-native/app.json': 'same' }), []);
});

test('real Git audit accepts committed UI changes and rejects native plugin changes', async t => {
 const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
 const { tmpdir } = await import('node:os');
 const { join } = await import('node:path');
 const { execFileSync } = await import('node:child_process');
 const { audit } = await import('../scripts/auto-ota-compatibility.mjs');
 const root = mkdtempSync(join(tmpdir(), 'whisper-ota-'));
 const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
 const commit = (message) => git('-c', 'commit.gpgsign=false', 'commit', '-qm', message);
 const write = (path, text) => writeFileSync(join(root, path), text);
 try {
  mkdirSync(join(root, 'whisper-native/plugins'), { recursive: true });
  try { git('init', '-q'); } catch (error) { if (error.code === 'EPERM' && !process.env.CI) { t.skip('This execution environment blocks Git subprocesses; CI runs the integration test.'); return; } throw error; }
  git('config', 'user.email', 'ota-test@example.invalid'); git('config', 'user.name', 'OTA Test'); git('config', 'commit.gpgsign', 'false');
  write('whisper-native/app.json', JSON.stringify({ expo: { version: '1.3.6', runtimeVersion: { policy: 'appVersion' } } }));
  write('whisper-native/eas.json', JSON.stringify({ build: { production: { channel: 'production' } } }));
  write('whisper-native/plugins/service.js', 'native version one');
  git('add', '.'); commit('Production APK');
  const built = git('rev-parse', 'HEAD');
  const buildsFile = join(root, 'builds.json');
  writeFileSync(buildsFile, JSON.stringify([{ ...base, gitCommitHash: built }]));
  write('whisper-native/screen.tsx', 'UI change'); git('add', 'whisper-native/screen.tsx'); commit('UI');
  assert.doesNotThrow(() => audit(buildsFile, { root }));
  write('whisper-native/plugins/service.js', 'native version two'); git('add', 'whisper-native/plugins/service.js'); commit('Native');
  assert.throws(() => audit(buildsFile, { root }), /Native build inputs changed/);
 } finally { rmSync(root, { recursive: true, force: true }); }
});


test('the CLI resolves repository files independently of its working directory', async () => {
 const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
 const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
 const { audit } = await import('../scripts/auto-ota-compatibility.mjs');
 const folder = mkdtempSync(join(tmpdir(), 'ota-root-'));
 try { const file = join(folder, 'builds.json'); writeFileSync(file, '[]'); assert.throws(() => audit(file), /No successful production Android APK/); }
 finally { rmSync(folder, { recursive: true, force: true }); }
});
