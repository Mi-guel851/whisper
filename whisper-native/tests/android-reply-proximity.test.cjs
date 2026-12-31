const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const React=require('react');
const Renderer=require('react-test-renderer');
const load=require('./helpers/load-tsx.cjs');
const root=path.resolve(__dirname,'..');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;

test('headless reply uses the current session, stable retry identity and never navigates',async()=>{
 let registered,owner,received,removed=0;const notices=[];
 let session={user:{id:'11111111-1111-4111-8111-111111111111'}};
 let outcome={status:'done',message:'Reply sent.'};
 const module=load(path.join(root,'lib/backgroundNotificationReply.ts'),{
  'react-native':{Platform:{OS:'android'},AppRegistry:{registerHeadlessTask:(name,task)=>{registered={name,task}}}},
  './sessionRestore':{readStoredSession:async()=>null},
  './localFirst/account':{setLocalAccount:id=>owner=id,localAccount:()=>owner},
  './localFirst/sender':{sendQueuedEntry:async()=>({ok:true,message:{id:'sent'}})},
  './supabase':{authRequest:async(_label,fn)=>fn(),supabase:{auth:{getSession:async()=>({data:{session}})}}},
  './dms':{sendMessage:async()=>({ok:true,message:{id:'sent'}})},
  './messageNotificationActions':{replyFromNotification:async(...args)=>{received=args;return outcome}},
  './outbox':{loadOutbox:async()=>{},setOutboxAccount:value=>owner=value,registerOutboxSender:()=>()=>removed++},
  './notificationActionCore':{isRouteId:value=>/^[a-f0-9-]{36}$/.test(value)},
  './safeNotifications':{scheduleNotificationAsync:async value=>notices.push(value)},
 });
 assert.equal(registered.name,'WhisperNotificationReply');
 const task={replyId:'22222222-2222-4222-8222-222222222222',response:{actionIdentifier:'whisper-message-reply',userText:'hello',notification:{request:{identifier:'33333333-3333-4333-8333-333333333333',content:{data:{userId:'untrusted'}}}}}};
 await module.sendBackgroundNotificationReply(task);
 assert.equal(owner,session.user.id);assert.deepEqual(received,[task.response.notification.request.identifier,session.user.id,'hello',`shade-${task.replyId}`]);
 assert.equal(removed,1);assert.equal(notices.length,0);
 const first=received[3];await module.sendBackgroundNotificationReply(task);assert.equal(received[3],first);
 outcome={status:'queued',message:'Reply saved.'};await module.sendBackgroundNotificationReply(task);assert.equal(notices[0].content.body,'Reply saved.');
 session=null;received=null;await module.sendBackgroundNotificationReply(task);assert.equal(received,null);assert.match(notices[1].content.body,/Sign in/);
});

test('voice proximity owns one listener only while playing and resets the route on pause',async()=>{
 const native=[],modes=[];let listener,appState,callActive=false;
 const bridge={setVoiceNoteProximityActive:value=>native.push(value)};
 class Emitter{addListener(name,fn){assert.equal(name,'WhisperVoiceProximity');listener=fn;return{remove(){listener=null}}}}
 const {useVoiceNoteProximity}=load(path.join(root,'lib/voiceNoteProximity.ts'),{
  'react-native':{Platform:{OS:'android'},NativeModules:{WhisperCallService:bridge},NativeEventEmitter:Emitter,AppState:{addEventListener:(name,fn)=>{appState=fn;return{remove(){}}}}},
  'expo-audio':{setAudioModeAsync:async mode=>modes.push(mode.shouldRouteThroughEarpiece)},
  './voicePlaybackFocus':{isVoicePlaybackCallActive:()=>callActive},
 });
 function Harness({playing}){useVoiceNoteProximity(playing);return null}
 let tree;
 await Renderer.act(async()=>{tree=Renderer.create(React.createElement(Harness,{playing:false}))});assert.equal(native.length,0);
 await Renderer.act(async()=>{tree.update(React.createElement(Harness,{playing:true}))});assert.deepEqual(native,[true]);
 await Renderer.act(async()=>{listener({near:true});await Promise.resolve()});assert.deepEqual(modes,[true]);
 callActive=true;await Renderer.act(async()=>{listener({near:false});await Promise.resolve()});assert.deepEqual(modes,[true],'a late voice route cannot overwrite a call session');
 callActive=false;await Renderer.act(async()=>{appState('background');await Promise.resolve()});assert.equal(native.at(-1),false);assert.equal(modes.at(-1),false);
 await Renderer.act(async()=>{tree.update(React.createElement(Harness,{playing:false}))});assert.equal(listener,null);assert.equal(native.at(-1),false);
 await Renderer.act(async()=>tree.unmount());
});

test('native response patch intercepts only reply and is idempotent on the installed Expo delegate',()=>{
 const plugin=require('../plugins/withWhisperIncomingCall.js');
 const expo=path.dirname(require.resolve('expo-notifications/package.json'));
 const source=fs.readFileSync(path.join(expo,plugin.RESPONSE_FILE),'utf8');
 const patched=plugin.patchCallResponseSource(source);
 assert.equal(plugin.patchCallResponseSource(patched),patched);
 assert.match(patched,/WHISPER_HEADLESS_INLINE_REPLY/);
 assert.match(patched,/if \(handled == true\) return/);
 const worker=require('../plugins/notificationReplySources.js')('com.whisper.app');
 assert.match(worker,/HeadlessJsTaskConfig\("WhisperNotificationReply"/);
 assert.match(worker,/30000L/);assert.doesNotMatch(worker,/startActivity/);
 const push=fs.readFileSync(path.join(root,'lib/push.ts'),'utf8');
 const reply=push.slice(push.indexOf('identifier: MESSAGE_ACTIONS.reply'),push.indexOf('identifier: MESSAGE_ACTIONS.read'));
 assert.match(reply,/opensAppToForeground: HEADLESS_WRITE_OPENS_APP/);
});

test('jumping to a quoted/pinned message paints the target and clears the paint',async()=>{
 const ts=require('typescript');
 const source=fs.readFileSync(path.join(root,'app/conversation.tsx'),'utf8');
 const ast=ts.createSourceFile('conversation.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 let callback;
 function visit(node){if(ts.isVariableDeclaration(node)&&node.name.getText(ast)==='scrollToMessage')callback=node.initializer.arguments[0].getText(ast);ts.forEachChild(node,visit)}
 visit(ast);assert.ok(callback);
 const js=ts.transpile(`const jump=${callback}`,{target:ts.ScriptTarget.ES2022});
 let paint=null,clear,position;
 const args={jumpGeneration:{current:0},jumpRowsRef:{current:[{kind:'message',id:'target'}]},loadOlder:async()=>{},oldestLoadedRef:{current:null},atBottomRef:{current:true},setAtBottom(){},setJumpFocusId:value=>paint=value,jumpFocusTimer:{current:null},setTimeout:(fn,ms)=>{assert.equal(ms,2200);clear=fn;return 1},clearTimeout(){},scrollIndexRetries:{current:0},listRef:{current:{scrollToIndex:value=>position=value}},showToast(){throw Error('unexpected failure')}};
 const jump=new Function(...Object.keys(args),`${js};return jump;`)(...Object.values(args));
 assert.equal(await jump('target'),true);assert.equal(paint,'target');assert.equal(position.index,0);assert.equal(position.viewPosition,0.5);
 clear();assert.equal(paint,null);assert.match(source,/item.message.id === jumpFocusId/);
});
