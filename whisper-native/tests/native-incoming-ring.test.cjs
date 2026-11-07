const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const notifications = require('../plugins/withWhisperNotifications');
const incoming = require('../plugins/withWhisperIncomingCall');
const sdk = path.dirname(require.resolve('expo-notifications/package.json'));
const read = relative => fs.readFileSync(path.join(sdk, relative), 'utf8');

function stoppedReader(platform, bridge) {
  const { stripTypeScriptTypes } = require('node:module');
  const { runInNewContext } = require('node:vm');
  const source = fs.readFileSync(path.join(__dirname, '../lib/calls/incomingCallChannel.ts'), 'utf8');
  const begin = source.indexOf('export async function wasIncomingCallStopped');
  const end = source.indexOf('\nconst pendingPresentations', begin);
  const code = stripTypeScriptTypes(source.slice(begin, end).replace('export ', ''));
  return runInNewContext(code + '\nwasIncomingCallStopped', {
    Platform: { OS: platform }, NativeModules: { WhisperCallService: bridge },
    ringingNotificationIdentifier: id => id || null,
  });
}

test('cold-start recovery checks the native terminal record for the exact call', async () => {
  const seen = [];
  const readStopped = stoppedReader('android', { isIncomingCallStopped: async id => { seen.push(id); return id === 'ended'; } });
  assert.equal(await readStopped('ended'), true);
  assert.equal(await readStopped('fresh'), false);
  assert.deepEqual(seen, ['ended', 'fresh']);
});

test('missing native support and non-Android clients retain normal call recovery', async () => {
  assert.equal(await stoppedReader('android', undefined)('fresh'), false);
  assert.equal(await stoppedReader('ios', { isIncomingCallStopped: () => { throw Error('must not call'); } })('fresh'), false);
  assert.equal(await stoppedReader('android', { isIncomingCallStopped: () => { throw Error('must not call'); } })(null), false);
});

test('a native lookup failure does not bypass the existing server-verified call recovery', async () => {
  assert.equal(await stoppedReader('android', { isIncomingCallStopped: async () => { throw Error('bridge unavailable'); } })('fresh'), false);
});

test('remote and local Expo presentation both hand incoming calls to the native service', () => {
  const patched = notifications.patchPresentationSource(read(notifications.PRESENTATION_FILE));
  assert.equal((patched.match(/WhisperIncomingCallService.present\(/g) || []).length, 2);
  assert.match(patched, /WhisperIncomingCallService.stop\(context, identifier\)/);
  assert.match(patched, /WhisperIncomingCallService.stopAll\(context\)/);
  assert.equal(notifications.patchPresentationSource(patched), patched);
});

test('call channel is enforced after Expo fallback and decline does not launch the app', () => {
  const patched = notifications.patchExpoNotificationBuilderSource(read(notifications.BUILDER_FILE));
  const force = patched.indexOf('WHISPER_FINAL_CALL_CHANNEL');
  assert.ok(force >= 0 && force < patched.indexOf('val built = builder.build()'));
  assert.match(patched.slice(force), /builder.setChannelId\(expo.modules.notifications.whisper.WhisperIncomingCall.resolveChannel\(context\)\)/);
  assert.match(patched, /NotificationAction\("whisper-call-decline", "Decline", false\)/);
  assert.equal(notifications.patchExpoNotificationBuilderSource(patched), patched);
});

test('native responses stop audio before any server or JavaScript action', () => {
  const patched = incoming.patchCallResponseSource(read(incoming.RESPONSE_FILE));
  assert.ok(patched.indexOf('WhisperIncomingCallService.stop(context, callId)') < patched.indexOf('getMethod("declineIncomingCall"'));
  assert.ok(patched.indexOf('getMethod("declineIncomingCall"') < patched.indexOf('openAppToForeground(context, notificationResponse)'));
  assert.equal(incoming.patchCallResponseSource(patched), patched);
});

test('manifest registers one private phoneCall service without microphone service type', () => {
  const manifest = { application: [{}] };
  incoming.addCallActivity(manifest);
  incoming.addCallActivity(manifest);
  const services = manifest.application[0].service;
  assert.equal(services.length, 1);
  assert.equal(services[0].$['android:exported'], 'false');
  assert.equal(services[0].$['android:foregroundServiceType'], 'phoneCall');
  assert.equal(manifest['uses-permission'].filter(p => p.$['android:name'] === 'android.permission.MANAGE_OWN_CALLS').length, 1);
});
