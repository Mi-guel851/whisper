import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { androidPushData } from '../../supabase/functions/_shared/pushPayload.ts';
import { isRingingCallPush } from '../lib/calls/incomingCallChannelCore.ts';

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
// Minimal Expo build anchors; patch/idempotence tests, not Android rendering.
const builder = `override suspend fun build(): Notification {
    val builder = createBuilder()
    applySoundsAndVibrations(content, builder)
${notifications.CONTENT_INTENT_ANCHOR}
    return builder.build()
  }`;

test('incoming calls get native CallStyle actions with the existing authenticated response IDs', () => {
  const patched = notifications.patchExpoNotificationBuilderSource(builder);
  assert.match(patched, /NotificationCompat.CallStyle.forIncomingCall\(caller, decline, answer\)/);
  assert.match(patched, /NotificationAction\("whisper-call-accept", "Answer", true\)/);
  assert.match(patched, /NotificationAction\("whisper-call-decline", "Decline", false\)/);
  assert.ok(patched.indexOf('builder.clearActions()') < patched.indexOf('CallStyle.forIncomingCall'));
  assert.match(patched, /builder\.setOnlyAlertOnce\(expo\.modules\.notifications\.whisper\.WhisperIncomingCall\.hasPresentedRing/);
  assert.equal(notifications.patchExpoNotificationBuilderSource(patched), patched);
});

test('the full-screen activity gets the same bounded remote/local deadline as the ringing row', () => {
  const patched = notifications.patchExpoNotificationBuilderSource(builder);
  assert.match(patched, /builder.setFullScreenIntent\(callScreen, true\)/);
  assert.match(patched, /WhisperIncomingCallActivity.pendingIntent/);
  assert.match(patched, /putLong\([^\n]+DEADLINE_EXTRA, System.currentTimeMillis\(\) \+ remainingMs\)/);
  assert.match(patched, /putLong\([^\n]+DEADLINE_EXTRA, System.currentTimeMillis\(\) \+ minOf\(remainingMs, localRemaining\)\)/);
  assert.match(patched, /built.flags = built.flags or Notification.FLAG_INSISTENT or Notification.FLAG_NO_CLEAR/);
});

test('older full-screen-only builders upgrade without duplicating ring or call-style blocks', () => {
  for (const old of [notifications.CONTENT_INTENT_PATCHED_V1, notifications.CONTENT_INTENT_PATCHED_V2]) {
    const patched = notifications.patchExpoNotificationBuilderSource(builder.replace(notifications.CONTENT_INTENT_ANCHOR, old));
    assert.equal((patched.match(/WHISPER_NATIVE_INCOMING_CALL_STYLE/g) ?? []).length, 1);
    assert.equal((patched.match(/WHISPER_INCOMING_CALL_RING_STATE/g) ?? []).length, 1);
    assert.equal(notifications.patchExpoNotificationBuilderSource(patched), patched);
  }
});

test('Answer and Decline silence the native row before opening a cold app; responses still reach Expo', () => {
  const anchor = '  override fun handleNotificationResponse(notificationResponse: NotificationResponse) {';
  const source = anchor + '\n    openAppToForeground(context, notificationResponse)\n    queueForListeners(notificationResponse)\n  }';
  const patched = incoming.patchCallResponseSource(source);
  assert.ok(patched.indexOf('NotificationsService.dismiss') < patched.indexOf('openAppToForeground'));
  assert.match(patched, /categoryId == "whisper-call"/);
  assert.match(patched, /actionIdentifier in listOf\("whisper-call-accept", "whisper-call-decline"\)/);
  assert.ok(patched.includes('queueForListeners(notificationResponse)'));
  assert.equal(incoming.patchCallResponseSource(patched), patched);
  assert.throws(() => incoming.patchCallResponseSource('changed SDK'), /anchor changed/);
});

test('only the narrow call activity has lock-screen flags and it cannot be launched by other apps', () => {
  const manifest = { application: [{ activity: [{ $: { 'android:name': '.MainActivity' } }] }] };
  incoming.addCallActivity(manifest); incoming.addCallActivity(manifest);
  const activities = manifest.application[0].activity;
  assert.equal(activities.length, 2);
  assert.equal(activities[0].$['android:showWhenLocked'], undefined);
  const flags = activities[1].$;
  assert.equal(flags['android:exported'], 'false');
  assert.equal(flags['android:showWhenLocked'], 'true');
  assert.equal(flags['android:turnScreenOn'], 'true');
  assert.equal(flags['android:excludeFromRecents'], 'true');
});

test('the native screen uses immutable intents and retires with its call or deadline', () => {
  const source = read('plugins/android/WhisperIncomingCallActivity.kt');
  assert.match(source, /PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE/);
  assert.match(source, /minOf\(intent.getLongExtra\(DEADLINE_EXTRA, 0L\), now \+ 30000L\)/);
  assert.match(source, /\(it.tag == callId \|\| it.notification.extras.getString\(WhisperIncomingCallService.ID_EXTRA\) == callId\) && it.notification.category == android.app.Notification.CATEGORY_CALL/);
  assert.match(source, /if \(!present \|\| System.currentTimeMillis\(\) >= deadlineAt\) finish\(\)/);
  assert.match(source, /handler.removeCallbacksAndMessages\(null\)/);
  assert.doesNotMatch(source, /requestDismissKeyguard|MediaPlayer|RingtoneManager|RECORD_AUDIO|getUserMedia/);
});

test('the native call service promotes an alerting CallStyle instead of silencing the heads-up', () => {
  const service = read('plugins/android/WhisperIncomingCallService.kt');
  assert.match(service, /NotificationCompat\.Builder\(this, supplied\)[\s\S]*?setForegroundServiceBehavior\(NotificationCompat\.FOREGROUND_SERVICE_IMMEDIATE\)/);
  assert.match(service, /startForeground\(SERVICE_ID, incoming, ServiceInfo\.FOREGROUND_SERVICE_TYPE_PHONE_CALL\)/);
  assert.doesNotMatch(service, /setSilent\(true\)|MediaPlayer|VibrationEffect/);
  assert.match(incoming.WHISPER_INCOMING_CALL_KOTLIN, /NotificationManager\.IMPORTANCE_HIGH/);
});

test('the ringtone repair uses a fresh native channel and preserves user-selected sound/importance', () => {
  const source = incoming.WHISPER_INCOMING_CALL_KOTLIN;
  assert.match(source, /old.importance == NotificationManager.IMPORTANCE_NONE \|\| old.hasUserSetSound\(\)/);
  assert.match(source, /val badImportance = !old.hasUserSetImportance\(\)/);
  assert.match(source, /val id = "whisper_incoming_calls_v3"/);
  assert.match(source, /channel.setSound\(Settings.System.DEFAULT_RINGTONE_URI/);
  assert.match(source, /setUsage\(AudioAttributes.USAGE_NOTIFICATION_RINGTONE\)/);
  assert.doesNotMatch(source, /deleteNotificationChannel|MediaPlayer|RingtoneManager/);
});

test('message sounds repair PRIVATE channels, keep named resources across upgrades and create cold channels', () => {
  const source = read('plugins/android/WhisperSoundChannels.kt');
  assert.match(source, /getNotificationChannel\(id\) \?: run/);
  assert.match(source, /repaired.lockscreenVisibility = old.lockscreenVisibility/);
  assert.match(source, /repaired.group = old.group/);
  assert.match(source, /repaired.setBypassDnd\(old.canBypassDnd\(\)\)/);
  assert.match(source, /isNumericAppResource\(context, oldSound\)/);
  assert.match(source, /appendPath\("raw"\).appendPath\(name\)/);
  assert.doesNotMatch(source, /VISIBILITY_NO_OVERRIDE|deleteNotificationChannel/);
  assert.match(source, /if \(requestedId == WhisperIncomingCall.CHANNEL_ID\) return WhisperIncomingCall.resolveChannel/);
});

test('missed-call and message sound choices keep server routing, and controls never qualify as rings', () => {
  for (const sound of ['whisper_chime', 'ring_burst', 'send_snap', 'silent', 'custom']) {
    const message = androidPushData({ route: 'message', title: 'Anonymous', body: 'Message', sound, customSoundVersion: 4 });
    const missed = androidPushData({ route: 'missed_call', title: 'Anonymous', body: 'Missed', sound, customSoundVersion: 4 });
    assert.equal(isRingingCallPush(message), false); assert.equal(isRingingCallPush(missed), false);
    assert.equal(message.channelId, sound === 'custom' ? 'messages_custom_v4' : `messages_${sound}_v3`);
    assert.equal(missed.channelId, sound === 'custom' ? 'calls_custom_v4' : `calls_${sound}_v3`);
  }
  assert.equal(isRingingCallPush({ type: 'call_cancel', action: 'cancel' }), false);
  assert.equal(isRingingCallPush({ type: 'call', action: 'cancel' }), false);
});

test('native changes require a new app-version runtime instead of an incompatible 1.2.4 OTA', () => {
  const config = JSON.parse(read('app.json')).expo;
  assert.notEqual(config.version, '1.2.4'); assert.ok(config.android.versionCode > 10);
  assert.equal(config.runtimeVersion.policy, 'appVersion');
});
