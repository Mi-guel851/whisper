const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const notifications = require('../plugins/withWhisperNotifications');
const incoming = require('../plugins/withWhisperIncomingCall');
const sdk = path.dirname(require.resolve('expo-notifications/package.json'));
const read = relative => fs.readFileSync(path.join(sdk, relative), 'utf8');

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
