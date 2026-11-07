import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {loadStripped} from '../whisper-native/tests/helpers/load-stripped.mjs';
const require=createRequire(import.meta.url);
const plugin=require('../whisper-native/plugins/withWhisperNotifications.js');
const incoming=require('../whisper-native/plugins/withWhisperIncomingCall.js');
const recovery=require('../whisper-native/plugins/pushRecoverySources.js');
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const payload=loadStripped(new URL('../supabase/functions/_shared/pushPayload.ts',import.meta.url),{},['usesAndroidRenderer','androidPushData']);
test('only explicitly iOS registrations get an FCM system alert; unknown Android registrations stay on the app renderer',()=>{
 for(const platform of ['android','Android','web',null,undefined,''])assert.equal(payload.usesAndroidRenderer(platform),true);
 for(const platform of ['ios','iOS'])assert.equal(payload.usesAndroidRenderer(platform),false);
 for(const file of ['notify-on-notification','notify-new-direct-message']) assert.match(read(`supabase/functions/${file}/index.ts`),/usesAndroidRenderer\(t.platform\)/);
});
test('ringing calls always request the phone ringtone channel, even when the in-app missed-call choice is silent/custom',()=>{
 for(const sound of ['silent','custom','send_snap',undefined]){
  const data=payload.androidPushData({route:'call',title:'Anonymous',body:'Incoming voice call',tag:'call',sound,customSoundVersion:3});
  assert.equal(data.channelId,'whisper_incoming_calls_v2');assert.equal(data.categoryId,'whisper-call');
 }
 assert.equal(payload.androidPushData({route:'missed_call',sound:'send_snap'}).channelId,'calls_send_snap_v3');
});
test('native ingress normalizes mixed pushes before Firebase can auto-display them',()=>{
 const service=recovery('com.whisper.app').WhisperMessagingService;
 const normalize=service.indexOf('override fun handleIntent(intent: Intent)');
 assert.ok(normalize>=0);assert.ok(service.indexOf('intent.removeExtra("gcm.n.e")',normalize)<service.indexOf('super.handleIntent(intent)',normalize));
 assert.match(service,/"direct_message", "dm" -> "message"/);assert.match(service,/"incoming_call" -> "call"/);
 assert.match(service,/copy\("message", "body", "gcm.n.body", "gcm.notification.body"\)/);
 assert.match(service,/if \(!WhisperPushRecovery.unlocked\(this\)\)/,'pre-unlock privacy remains a separate gate');
});
test('MessagingStyle Person and conversation shortcut receive the sender avatar, while hidden previews do not',()=>{
 const policy=plugin.WHISPER_POLICY_KOTLIN,conversations=plugin.WHISPER_CONVERSATIONS_KOTLIN;
 assert.match(policy,/setIcon\(androidx.core.graphics.drawable.IconCompat.createWithBitmap\(avatar \?: fallbackAvatar\(data\)\)\)/);
 assert.match(policy,/WhisperConversations.attach\(context, identifier, senderName, policy.bubbles, builder, portrait, sender\)/);
 assert.match(conversations,/if \(avatar != null\) IconCompat.createWithBitmap\(avatar\)/);
 assert.match(policy,/if \(previewMode == PREVIEW_HIDDEN\)/);
 assert.match(policy,/WhisperConversations.attach\(context, identifier, HIDDEN_TITLE, policy.bubbles, builder\)/);
});
test('actual SDK-generated builders use native routing before fallback, call style, ringtone attributes and an identifiable renderer',()=>{
 plugin.applyPatch(new URL('../whisper-native',import.meta.url).pathname);
 incoming.applyIncomingCallPatch(new URL('../whisper-native',import.meta.url).pathname);
 const root='whisper-native/node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/';
 const base=read(root+'notifications/presentation/builders/BaseNotificationBuilder.kt'),builder=read(root+'notifications/presentation/builders/ExpoNotificationBuilder.kt');
 assert.match(base,/WhisperSoundChannels.forPush\(context, it.data, requestedChannelId\)/);assert.match(base,/\?: "general_chime_v3"/);
 assert.match(builder,/NotificationCompat.CallStyle.forIncomingCall\(caller, decline, answer\)/);
 assert.match(builder,/setIcon\(androidx.core.graphics.drawable.IconCompat.createWithBitmap\(whisperAvatar/);
 assert.match(builder,/Notification.FLAG_INSISTENT/);assert.match(builder,/"whisper.renderer"/);
 assert.match(read('whisper-native/plugins/withWhisperIncomingCall.js'),/USAGE_NOTIFICATION_RINGTONE/);
 assert.equal(plugin.applyPatch(new URL('../whisper-native',import.meta.url).pathname),false,'repeated prebuild is idempotent');
});

test('the final sender portrait overrides Expo launcher fallbacks and Hidden clears it',()=>{
 const root='whisper-native/node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/';
 const builder=read(root+'notifications/presentation/builders/ExpoNotificationBuilder.kt');
 const final=builder.indexOf('WHISPER_FINAL_MESSAGE_PORTRAIT');
 assert.ok(final>builder.lastIndexOf('builder.setLargeIcon(largeIcon)'));
 assert.ok(final<builder.indexOf('    val built = builder.build()'));
 const block=builder.slice(final,builder.indexOf('    val built = builder.build()'));
 assert.match(block,/builder.setLargeIcon\(null as android.graphics.Bitmap\?\)/);
 assert.match(block,/badgedAvatar\(context, portrait\)/);
});
test('FCM metadata images pass through the same SVG-to-bitmap resolver as data-only avatars',()=>{
 const content=read('whisper-native/node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/notifications/model/RemoteNotificationContent.kt');
 assert.match(content,/avatarUri\(remoteMessage.data, remoteMessage.notification\?\.imageUrl\)/);
 assert.match(plugin.WHISPER_RELIABILITY_KOTLIN,/suppliedUri\?\.toString\(\)/);
 assert.match(plugin.WHISPER_RELIABILITY_KOTLIN,/removeSuffix\("\/svg"\) \+ "\/png"/);
});


test('legacy direct-message categories retain canonical conversation identity for avatar shortcuts',()=>{
 const delegate=read('whisper-native/node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/service/delegates/FirebaseMessagingDelegate.kt');
 const method=delegate.slice(delegate.indexOf('protected fun getNotificationIdentifier'));
 assert.match(method,/setOf\("message", "direct_message", "dm"\)/);
 assert.match(method,/contains\("whisper-message"\)/);
 assert.ok(method.indexOf('WHISPER_CANONICAL_CALL_IDENTIFIER')<method.indexOf('WHISPER_ONE_CONVERSATION_NOTIFICATION'));
 assert.match(plugin.WHISPER_CONVERSATIONS_KOTLIN,/removePrefix\("dm-"\)/);
});
