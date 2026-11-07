const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Expo resolves the patched notifications module as a forced source build on Android', async () => {
  const root = path.resolve(__dirname, '..');
  const moduleRoot = path.dirname(require.resolve('expo-modules-autolinking/package.json'));
  const { createAutolinkingOptionsLoader } = require(path.join(moduleRoot, 'build/commands/autolinkingOptions.js'));
  const options = await createAutolinkingOptionsLoader({ projectRoot: root }).getPlatformOptions('android');
  assert.ok(options.buildFromSource?.some(pattern => new RegExp(pattern).test('expo-notifications')));
  assert.ok(options.exclude.includes('expo-observe'));
  assert.ok(!options.exclude.includes('expo-notifications'));
});

test('the manifest service class name is retained in optimized builds', () => {
  const source = fs.readFileSync(path.join(__dirname, '../plugins/android/WhisperIncomingCallService.kt'), 'utf8');
  assert.match(source, /@androidx\.annotation\.Keep\s+class WhisperIncomingCallService : Service\(\)/);
});
