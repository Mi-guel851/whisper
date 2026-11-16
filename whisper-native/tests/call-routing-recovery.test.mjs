import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {isRingingCallPush, isPresentedRingingNotification} from '../lib/calls/incomingCallChannelCore.ts';
const require=createRequire(import.meta.url);
test('live legacy call payloads are calls despite generic message classification or sound channel',()=>{
 for(const data of [
  {type:'call'}, {type:'incoming_call'}, {notification_type:'call'}, {route:'call'},
  {type:'notification',route:'incoming_call',channelId:'general_chime_v3'},
  {type:'message',categoryId:'whisper-call',channelId:'messages_chime_v3'},
  {type:'other',categoryIdentifier:'whisper-call'},
  {channelId:'whisper_incoming_calls_v2'},
 ]) assert.equal(isRingingCallPush(data),true,JSON.stringify(data));
});
test('explicit incoming-call metadata cannot be downgraded to General when the payload type is generic',()=>{
 assert.equal(isRingingCallPush({type:'notification'},'whisper_incoming_calls_v2'),true);
 assert.equal(isRingingCallPush({type:'missed_call'},'whisper_incoming_calls_v2'),false);
});
test('terminal controls and missed calls cannot become live rings through stale categories or channels',()=>{
 for(const data of [
  {type:'missed_call',categoryId:'whisper-call'},
  {type:'message',route:'missed_call',channelId:'whisper_incoming_calls_v2'},
  {type:'call_cancel',categoryId:'whisper-call'},
  {type:'call',action:'cancel'}, {type:'call',action:'dismiss'},
  {type:'call',categoryIdentifier:'whisper-missed-call'},
  {type:'message'}, {type:'other',channelId:'general_chime_v3'},
 ]) assert.equal(isRingingCallPush(data),false,JSON.stringify(data));
});
test('a generic notification sharing the call ID cannot suppress recovery of the real ring',()=>{
 const row=(category,channel,id='call-1')=>({request:{identifier:id,content:{categoryIdentifier:category},trigger:{channelId:channel}}});
 assert.equal(isPresentedRingingNotification(row('whisper-message','messages_chime_v3'),'call-1'),false);
 assert.equal(isPresentedRingingNotification(row('whisper-call','general_chime_v3'),'call-1'),false);
 assert.equal(isPresentedRingingNotification(row('whisper-call','whisper_incoming_calls_v2'),'call-1'),true);
 assert.equal(isPresentedRingingNotification(row('whisper-call','whisper_incoming_calls_v3'),'call-1'),true);
 assert.equal(isPresentedRingingNotification(row('whisper-call','whisper_incoming_calls_v2','other'),'call-1'),false);
});
test('the installed SDK upgrades to canonical call category/ID and alerts on a corrected first ring',()=>{
 const plugin=require('../plugins/withWhisperNotifications.js');
 const incoming=require('../plugins/withWhisperIncomingCall.js');
 const root=new URL('../',import.meta.url).pathname;
 plugin.applyPatch(root); incoming.applyIncomingCallPatch(root);
 plugin.applyPatch(root); incoming.applyIncomingCallPatch(root);
 const read=p=>readFileSync(new URL('../node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/'+p,import.meta.url),'utf8');
 const content=read('notifications/model/RemoteNotificationContent.kt');
 const builder=read('notifications/presentation/builders/ExpoNotificationBuilder.kt');
 const delegate=read('service/delegates/FirebaseMessagingDelegate.kt');
 assert.match(content,/WhisperIncomingCall.isRingingCall\(remoteMessage.data, remoteMessage.notification\?\.channelId\)\) "whisper-call"/);
 assert.match(builder,/setOnlyAlertOnce\(expo.modules.notifications.whisper.WhisperIncomingCall.hasPresentedRing/);
 assert.match(builder,/Notification.FLAG_INSISTENT/);
 assert.ok(delegate.indexOf('WHISPER_CANONICAL_CALL_IDENTIFIER')<delegate.indexOf('WHISPER_ONE_CONVERSATION_NOTIFICATION'));
 assert.match(plugin.WHISPER_POLICY_KOTLIN,new RegExp(require('../plugins/notificationRendererVersion.js')),"the policy carries the shipped renderer revision");
});

test('the recovery scheduler replaces the generic alert with an audible request on the call channel',async()=>{
 const load=require('./helpers/load-tsx.cjs');
 const timing=await import('../lib/calls/incomingCallChannelCore.ts');
 const scheduled=[];
 const api=load(new URL('../lib/calls/incomingCallChannel.ts',import.meta.url).pathname,{
  './incomingCallChannelCore':timing,
  'react-native':{Platform:{OS:'android'},NativeModules:{WhisperCallService:{prepareIncomingCall:async()=>true}}},
  'expo-notifications':{
   AndroidImportance:{MAX:5},AndroidNotificationVisibility:{PUBLIC:1},AndroidAudioUsage:{NOTIFICATION_RINGTONE:6},AndroidAudioContentType:{SONIFICATION:4},
   setNotificationChannelAsync:async()=>{},
   getPresentedNotificationsAsync:async()=>[{request:{identifier:'call-1',content:{categoryIdentifier:'whisper-message'},trigger:{channelId:'general_chime_v3'}}}],
   scheduleNotificationAsync:async request=>{scheduled.push(request);return request.identifier;},
  },
 });
 assert.equal(await api.ensureIncomingCallNotification({callId:'call-1',conversationId:'chat',callerName:'Anonymous',startedAt:Date.now(),isCurrent:()=>true}),true);
 assert.equal(scheduled.length,1);
 assert.equal(scheduled[0].content.categoryIdentifier,'whisper-call');
 assert.equal(scheduled[0].trigger.channelId,'whisper_incoming_calls_v2');
 assert.equal(scheduled[0].content.sound,'default');
 assert.deepEqual(scheduled[0].content.vibrate,[0,1000,1000]);
});
