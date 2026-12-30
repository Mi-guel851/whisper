import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
function plugin(name) {
  const path = `plugins/${name}`;
  const requireFromPlugin = createRequire(new URL(`../${path}`, import.meta.url));
  const module = { exports: {} };
  vm.runInNewContext(read(path), { module, exports: module.exports,
    require: id => id === 'expo/config-plugins' ? { createRunOncePlugin: fn => fn } : requireFromPlugin(id) });
  return module.exports;
}
const notifications = plugin('withWhisperNotifications.js');
const incoming = plugin('withWhisperIncomingCall.js');
const callService = plugin('withWhisperCallService.js');

const machine = read('plugins/android/WhisperCallStateMachine.kt');
const ringService = read('plugins/android/WhisperIncomingCallService.kt');
const callActivity = read('plugins/android/WhisperIncomingCallActivity.kt');

test('the Kotlin state machine names the full lifecycle and makes terminals sticky', () => {
  for (const state of ['INCOMING', 'RINGING', 'CONNECTING', 'CONNECTED', 'RECONNECTING',
    'DECLINED', 'CANCELLED', 'MISSED', 'ENDED', 'FAILED']) {
    assert.match(machine, new RegExp(`\\b${state}\\b`), `state ${state}`);
  }
  assert.match(machine, /State\.DECLINED, State\.CANCELLED, State\.MISSED, State\.ENDED, State\.FAILED -> true/);
  assert.match(machine, /if \(isTerminal\(from\)\) return false/);
  // Answered calls can never become declined/cancelled/missed afterwards.
  assert.match(machine, /State\.CONNECTING ->\s*\n\s*to == State\.CONNECTED \|\| to == State\.RECONNECTING \|\| to == State\.ENDED \|\| to == State\.FAILED/);
  assert.match(machine, /@Synchronized\s*\n\s*fun onRingPresent/);
  assert.match(machine, /@Synchronized\s*\n\s*fun transition/);
  assert.match(machine, /@Synchronized\s*\n\s*fun retireRing/);
  // Deadlines never extend on duplicate delivery, and are hard-capped.
  assert.match(machine, /minOf\(current\.deadlineAt, boundedDeadline\)/);
  assert.match(machine, /MAX_RING_MS = 30000L/);
  assert.match(machine, /coerceAtMost\(now \+ MAX_RING_MS\)/);
  // One live call owns the machine; a different call id cannot take over.
  assert.match(machine, /current\.callId == callId/);
  assert.match(machine, /current\.callId != callId/);
});

test('the ringing service gates presentation and retires rings through the machine', () => {
  assert.match(ringService, /WhisperCallStateMachine\.onRingPresent\(context, id,/);
  // Generic stop retires only a still-ringing call as ENDED.
  assert.match(ringService, /retireRing\(context, id, WhisperCallStateMachine\.State\.ENDED\)/);
  // Deadline expiry in the tick is a MISSED outcome, everything else ENDED.
  assert.match(ringService, /finishRing\(if \(expired\) WhisperCallStateMachine\.State\.MISSED else WhisperCallStateMachine\.State\.ENDED\)/);
  assert.match(ringService, /fun finishRing\(terminal: WhisperCallStateMachine\.State = WhisperCallStateMachine\.State\.ENDED\)/);
});

test('the lock-screen activity records the decision and labels voice/video honestly', () => {
  assert.match(callActivity, /if \(key == ANSWER\) WhisperCallStateMachine\.State\.CONNECTING else WhisperCallStateMachine\.State\.DECLINED/);
  // The transition lands before the ring stops.
  assert.ok(callActivity.indexOf('WhisperCallStateMachine.transition') <
    callActivity.indexOf('WhisperIncomingCallService.stop(this, callId)'));
  // Deadline passing in the activity is recorded MISSED too.
  assert.match(callActivity, /retireRing\(this, callId, WhisperCallStateMachine\.State\.MISSED\)/);
  // Tri-state label: unknown stays neutral.
  assert.match(callActivity, /"Incoming video call"/);
  assert.match(callActivity, /"Incoming voice call"/);
  assert.match(callActivity, /"Incoming call"/);
  // Caller avatar rides the intent, scaled; absent avatar renders text-only.
  assert.match(callActivity, /ImageView\(this\)/);
  assert.match(callActivity, /scaledAvatar/);
  assert.match(callActivity, /AVATAR_MAX_PX = 192/);
});

test('fresh FCM delegate patch records caller cancellation before dismissal, idempotently', () => {
  const anchor = '    DebugLogging.logRemoteMessage("FirebaseMessagingDelegate.onMessageReceived: message", remoteMessage)';
  const source = `class FirebaseMessagingDelegate {\n  override fun onMessageReceived(remoteMessage: RemoteMessage) {\n${anchor}\n    handle(remoteMessage)\n  }\n}`;
  const patched = notifications.patchFirebaseMessagingDelegateSource(source);
  assert.ok(patched.includes('WHISPER_CALL_CANCEL_STATE'));
  assert.ok(patched.indexOf('WhisperCallStateMachine.transition') <
    patched.indexOf('NotificationsService.dismiss(context, arrayOf(identifier))'));
  assert.match(patched, /State\.CANCELLED/);
  assert.equal(notifications.patchFirebaseMessagingDelegateSource(patched), patched);
});

test('an already-patched delegate upgrades to record cancellation, exactly once', () => {
  // Simulate the pre-state-machine patched block by removing the cancel-state
  // chunk from the current constant.
  const simulatedOld = notifications.MESSAGE_RECEIVED_PATCHED.replace(
    /        \/\/ WHISPER_CALL_CANCEL_STATE[\s\S]*?State\.CANCELLED\)\n        \}\n/, '');
  assert.ok(!simulatedOld.includes('WHISPER_CALL_CANCEL_STATE'));
  const anchor = '    DebugLogging.logRemoteMessage("FirebaseMessagingDelegate.onMessageReceived: message", remoteMessage)';
  const source = `class FirebaseMessagingDelegate {\n${simulatedOld}${anchor}\n}`;
  const patched = notifications.patchFirebaseMessagingDelegateSource(source);
  assert.equal((patched.match(/WHISPER_CALL_CANCEL_STATE/g) ?? []).length, 1);
  assert.ok(patched.indexOf('WhisperCallStateMachine.transition') <
    patched.indexOf('NotificationsService.dismiss(context, arrayOf(identifier))'));
  assert.equal(notifications.patchFirebaseMessagingDelegateSource(patched), patched);
});

test('the full-screen intent carries server call_type and the caller avatar', () => {
  const builder = `override suspend fun build(): Notification {\n    val builder = createBuilder()\n    applySoundsAndVibrations(content, builder)\n${notifications.CONTENT_INTENT_ANCHOR}\n    return builder.build()\n  }`;
  const patched = notifications.patchExpoNotificationBuilderSource(builder);
  assert.match(patched, /whisperData\["call_type"\]/);
  assert.match(patched, /"video", "true" -> true/);
  assert.match(patched, /else -> null\s*\n\s*\}, whisperAvatar\)/);
  assert.equal(notifications.patchExpoNotificationBuilderSource(patched), patched);

  // Simulate an older build's pendingIntent call, then upgrade in place.
  const simulatedOld = patched.replace(
    /caller\.name\.toString\(\), expiresAt, answer, decline,[\s\S]*?\}, whisperAvatar\)/,
    'caller.name.toString(), expiresAt, answer, decline)');
  assert.ok(simulatedOld.includes('caller.name.toString(), expiresAt, answer, decline)'));
  const upgraded = notifications.patchExpoNotificationBuilderSource(simulatedOld);
  assert.match(upgraded, /whisperAvatar\)/);
  assert.equal((upgraded.match(/call_type/g) ?? []).length, 1);
  assert.equal(notifications.patchExpoNotificationBuilderSource(upgraded), upgraded);
});

test('Answer/Decline transitions land before the ring stops, fresh and upgraded', () => {
  const method = '  override fun handleNotificationResponse(notificationResponse: NotificationResponse) {';
  const source = `${method}\n    openAppToForeground(context, notificationResponse)\n    queueForListeners(notificationResponse)\n  }`;
  const patched = incoming.patchCallResponseSource(source);
  assert.ok(patched.includes('WHISPER_NATIVE_CALL_STATE'));
  assert.ok(patched.indexOf('WhisperCallStateMachine.transition') <
    patched.indexOf('WhisperIncomingCallService.stop(context, callId)'));
  assert.ok(patched.indexOf('NotificationsService.dismiss') < patched.indexOf('openAppToForeground'));
  assert.equal(incoming.patchCallResponseSource(patched), patched);

  // Simulate the pre-state-machine patched handler and upgrade it in place.
  const simulatedOld = patched.replace(
    /      \/\/ WHISPER_NATIVE_CALL_STATE[\s\S]*?State\.DECLINED\)\n/, '');
  assert.ok(!simulatedOld.includes('WHISPER_NATIVE_CALL_STATE'));
  const upgraded = incoming.patchCallResponseSource(simulatedOld);
  assert.equal((upgraded.match(/WHISPER_NATIVE_CALL_STATE/g) ?? []).length, 1);
  assert.ok(upgraded.indexOf('WhisperCallStateMachine.transition') <
    upgraded.indexOf('WhisperIncomingCallService.stop(context, callId)'));
  assert.equal(incoming.patchCallResponseSource(upgraded), upgraded);
});

test('the plugin copies the state machine and the bridge exposes it to JS', () => {
  assert.match(read('plugins/withWhisperIncomingCall.js'),
    /copyFileSync\(path\.join\(__dirname, "android", "WhisperCallStateMachine\.kt"\)/);
  const sources = JSON.stringify(callService.kotlinSources('com.whisper.app'));
  assert.match(sources, /fun setNativeCallState\(callId: String, state: String, promise: Promise\)/);
  assert.match(sources, /fun getNativeCallState\(promise: Promise\)/);
  assert.match(sources, /WhisperCallStateMachine\.transition\(context, callId, parsed\)/);
  assert.match(sources, /WhisperCallStateMachine\.snapshot\(context\)/);
});

test('JS mirrors the media phase and the cold-start sweep honours native terminals', () => {
  const foreground = read('lib/calls/callForeground.ts');
  assert.match(foreground, /export type NativeCallState/);
  assert.match(foreground, /export function reportNativeCallState/);
  assert.match(foreground, /export async function getNativeCallState/);

  const provider = read('components/calls/CallSessionProvider.tsx');
  assert.match(provider, /reportNativeCallState\(call\.callId, mediaState\)/);
  assert.match(provider, /reportNativeCallState\(lastIncomingCallIdRef\.current, "ENDED"\)/);
  assert.match(provider, /call\.status === "in_call" \? "CONNECTED"/);

  const channel = read('lib/calls/incomingCallChannel.ts');
  assert.match(channel, /getNativeCallState/);
  assert.match(channel, /snapshot\.state === "CANCELLED"/);
  assert.match(channel, /snapshot\.state === "MISSED"/);
});

test('XOS guidance is brand-gated and the push stamps server call_type', () => {
  assert.match(read('lib/backgroundPresence.ts'), /export function isTranssionDevice/);
  assert.match(read('lib/backgroundPresence.ts'), /infinix\|tecno\|itel\|transsion/);
  const sounds = read('app/notification-sounds.tsx');
  /* The copy lives with the OEM guidance data; the screen renders it. */
  assert.match(read('lib/backgroundPresence.ts'), /Calls on Infinix and Tecno phones/);
  assert.match(sounds, /oemGuidance\.sectionTitle/);
  assert.match(sounds, /openBatteryOptimizationSettings/);
  assert.match(sounds, /openNotificationSettings\(RINGING_CHANNEL_ID\)/);
  assert.match(read('lib/backgroundPresence.ts'), /Force-stopping/);

  const edge = readFileSync(new URL('../../supabase/functions/notify-on-notification/index.ts', import.meta.url), 'utf8');
  assert.match(edge, /\.from\("call_logs"\)\s*\n\s*\.select\("call_type"\)/);
  assert.match(edge, /enrichedMeta\.call_type = callType/);
});
