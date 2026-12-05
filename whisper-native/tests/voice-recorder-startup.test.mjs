import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import path from 'node:path';
const require=createRequire(import.meta.url),React=require('react'),Renderer=require('react-test-renderer'),load=require('./helpers/load-tsx.cjs');
const {createMediaScope}=require('../lib/mediaScope.ts');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve}};
function harness({granted=true,permission,prepare,stop,getPermission,stopError=false}={}){
 let latest,view,focused=true,live=false,prepared=false;const events=new Set(),calls={requests:0,prepares:0,records:0,stops:0,modes:[]};
 const scope=createMediaScope(true),isFocused=()=>focused;
 const app={currentState:'active',addEventListener:(_name,fn)=>{events.add(fn);return{remove:()=>events.delete(fn)}}};
 const native={uri:'file:///voice.m4a',prepareToRecordAsync:async()=>{calls.prepares++;if(prepare)await prepare.promise;prepared=true},record:()=>{calls.records++;live=true},stop:async()=>{calls.stops++;if(stopError)throw Error('native-stop-error');if(stop)await stop.promise;live=false;prepared=false},pause:()=>{live=false},getStatus:()=>({canRecord:prepared,isRecording:live,durationMillis:1800,metering:-12})};
 const {useVoiceRecorder}=load(path.resolve(import.meta.dirname,'../lib/useVoiceRecorder.ts'),{
  './localFirst/account': {localAccount:()=> 'owner'}, './localFirst/media': {retainMedia:async input=>input.uri},
  'expo-audio':{AudioQuality:{HIGH:'high'},IOSOutputFormat:{MPEG4AAC:'aac'},useAudioRecorder:()=>native,getRecordingPermissionsAsync:()=>getPermission?getPermission.promise:Promise.resolve({granted}),requestRecordingPermissionsAsync:()=>{calls.requests++;return permission?permission.promise:Promise.resolve({granted})},setAudioModeAsync:async mode=>calls.modes.push(mode)},
  'react-native':{Platform:{select:value=>value.android},AppState:app},'react-native-reanimated':{useSharedValue:value=>React.useRef({value}).current,withSpring:value=>value},'@/lib/errors':{safeErrorMessage:(_error,fallback)=>fallback},
 });
 function Probe(){latest=useVoiceRecorder(scope,isFocused);return null;}
 return{calls,scope,events,get recorder(){return latest},async mount(){await Renderer.act(async()=>{view=Renderer.create(React.createElement(Probe))})},async unmount(){await Renderer.act(async()=>view?.unmount())},background(){app.currentState='background';scope.setActive(false);for(const fn of events)fn('background')},foreground(){app.currentState='active';scope.setActive(true);for(const fn of [...events])fn('active')},blur(){focused=false;scope.setActive(false)}};
}
async function bounded(promise){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Recording operation did not settle')),2000)})])}finally{clearTimeout(timer)}}
test('tap shows starting immediately and a granted microphone records once, without another permission prompt',async()=>{
 const prepare=deferred(),h=harness({prepare});await h.mount();let starting;
 try{
  await Renderer.act(async()=>{starting=h.recorder.start()});assert.equal(h.recorder.status,'starting');assert.equal(h.recorder.isRecording,true);assert.equal(h.calls.requests,0);
  await Renderer.act(async()=>{prepare.resolve();await starting});assert.equal(h.recorder.status,'recording');assert.equal(h.calls.records,1);
  await Renderer.act(async()=>h.recorder.cancel());assert.equal(h.recorder.completed,null);assert.equal(h.calls.stops,1);
 }finally{await h.unmount()}
});
test('permission activity may pause/resume the same chat and granting permission continues the original tap',async()=>{
 const permission=deferred(),h=harness({granted:false,permission});await h.mount();let starting;
 try{
  await Renderer.act(async()=>{starting=h.recorder.start()});assert.equal(h.calls.requests,1);
  await Renderer.act(async()=>{h.background();permission.resolve({granted:true})});
  assert.equal(h.calls.records,0,'never start while backgrounded');assert.equal(h.recorder.status,'starting');
  await Renderer.act(async()=>{h.foreground();await bounded(starting)});assert.equal(h.calls.records,1);assert.equal(h.recorder.status,'recording');assert.equal(h.events.size,0);
  await Renderer.act(async()=>h.recorder.cancel());
 }finally{await h.unmount()}
});
test('denied permissions return to idle with a readable error instead of a silent mic',async()=>{
 const h=harness({granted:false});await h.mount();try{
  await Renderer.act(async()=>h.recorder.start());assert.equal(h.recorder.status,'idle');assert.match(h.recorder.error,/Microphone access/);assert.equal(h.calls.prepares,0);
 }finally{await h.unmount()}
});
test('stop requested during startup settles once instead of awaiting its own stop promise',async()=>{
 const prepare=deferred(),h=harness({prepare});await h.mount();let start,stop,duplicate;
 try{
  await Renderer.act(async()=>{start=h.recorder.start();stop=h.recorder.stop();duplicate=h.recorder.stop()});assert.equal(stop,duplicate);
  await Renderer.act(async()=>{prepare.resolve();await bounded(Promise.all([start,stop]))});assert.equal(h.calls.stops,1);assert.equal(h.recorder.status,'idle');assert.equal(h.recorder.completed.uri,'file:///voice.m4a');
 }finally{await h.unmount()}
});
test('rapid taps share one pending start',async()=>{
 const prepare=deferred(),h=harness({prepare});await h.mount();let a,b;
 try{
  await Renderer.act(async()=>{a=h.recorder.start();b=h.recorder.start()});assert.equal(a,b);assert.equal(h.calls.prepares,1);
  await Renderer.act(async()=>{prepare.resolve();await a});assert.equal(h.calls.records,1);await Renderer.act(async()=>h.recorder.cancel());
 }finally{await h.unmount()}
});
test('leaving the route during a permission dialog cannot start a microphone after a late grant',async()=>{
 const permission=deferred(),h=harness({granted:false,permission});await h.mount();let start;
 try{
  await Renderer.act(async()=>{start=h.recorder.start();await Promise.resolve()});
  await Renderer.act(async()=>{h.background();h.blur();h.foreground();permission.resolve({granted:true});await start});assert.equal(h.calls.records,0);assert.equal(h.recorder.status,'idle');
 }finally{await h.unmount()}
});
test('ordinary backgrounding during preparation still cancels an already-authorized start',async()=>{
 const prepare=deferred(),h=harness({prepare});await h.mount();let start;
 try{
  await Renderer.act(async()=>{start=h.recorder.start()});
  await Renderer.act(async()=>{h.background();h.foreground();prepare.resolve();await start});assert.equal(h.calls.records,0);assert.equal(h.recorder.status,'idle');assert.equal(h.calls.modes.at(-1).allowsRecording,false);
 }finally{await h.unmount()}
});
test('cancel during preparation prevents late recording and discards the file',async()=>{
 const prepare=deferred(),h=harness({prepare});await h.mount();let start,cancel;
 try{
  await Renderer.act(async()=>{start=h.recorder.start();await Promise.resolve()});await Renderer.act(async()=>{cancel=h.recorder.cancel();prepare.resolve();await bounded(Promise.all([start,cancel]))});assert.equal(h.calls.records,0);assert.equal(h.recorder.completed,null);assert.equal(h.recorder.status,'idle');
 }finally{await h.unmount()}
});
test('cancel racing with stop shares native finalization and cannot publish a discarded recording',async()=>{
 const stop=deferred(),h=harness({stop});await h.mount();let ending,cancel;
 try{
  await Renderer.act(async()=>h.recorder.start());
  await Renderer.act(async()=>{ending=h.recorder.stop();cancel=h.recorder.cancel();stop.resolve();await bounded(Promise.all([ending,cancel]))});assert.equal(h.calls.stops,1);assert.equal(h.recorder.completed,null);assert.equal(h.recorder.status,'idle');
 }finally{stop.resolve();await h.unmount()}
});
test('permission waits release their foreground listener on unmount',async()=>{
 const permission=deferred(),h=harness({granted:false,permission});await h.mount();let start;
 await Renderer.act(async()=>{start=h.recorder.start()});await Renderer.act(async()=>{h.background();permission.resolve({granted:true})});assert.equal(h.events.size,1);
 await h.unmount();await bounded(start);assert.equal(h.events.size,0);assert.equal(h.calls.records,0);
});
test('the starting panel explains setup, disables pause/stop, and keeps cancellation available',async()=>{
 const styles=new Proxy({},{get:()=>({})});let cancel=0,view;
 const {VoiceRecorderPanel}=load(path.resolve(import.meta.dirname,'../components/VoiceRecorderPanel.tsx'),{
  '@/components/BrandIcon':{BrandIonicons:'Icon'},'@/lib/safeBlur':{BlurView:'Blur'},'@/lib/blur':{BLUR_METHOD:'none'},'expo-linear-gradient':{LinearGradient:'Gradient'},
  'react-native':{View:'View',Text:'Text',Pressable:'Pressable',StyleSheet:{create:value=>value}},
  'react-native-reanimated':{__esModule:true,default:{View:'AnimatedView'},useSharedValue:value=>React.useRef({value}).current,useAnimatedStyle:fn=>fn(),withTiming:value=>value,Easing:{},withRepeat:value=>value},
  './VoiceNotePlayer':{VoiceNotePlayer:()=>null},'@/components/ViewOnceMark':{ViewOnceMark:()=>null},'./LiveWaveform':{LiveWaveform:()=>null},'./Waveform':{Waveform:()=>null},
  '@/lib/format':{formatElapsed:()=> '0:00'},'@/lib/haptics':{vibrate(){}},'@/lib/theme':{COLORS:{},GLASS:{},GRADIENT_COLORS:['#123','#456'],RADIUS:{},useStyles:()=>styles},
 });
 try{
  await Renderer.act(async()=>{view=Renderer.create(React.createElement(VoiceRecorderPanel,{recorder:{status:'starting',elapsedMs:0,metering:{value:0},cancel:()=>{cancel++}},pending:null,onSend(){},onDiscard(){}}))});
  assert.ok(view.root.findAllByType('Text').some(node=>node.props.children==='Starting microphone…'));
  assert.equal(view.root.findByProps({accessibilityLabel:'Pause recording'}).props.disabled,true);
  assert.equal(view.root.findByProps({accessibilityLabel:'Stop recording'}).props.disabled,true);
  await Renderer.act(async()=>view.root.findByProps({accessibilityLabel:'Cancel recording'}).props.onPress());assert.equal(cancel,1);
 }finally{await Renderer.act(async()=>view?.unmount());}
});
test('denial during the permission activity still explains microphone access, not just interruption',async()=>{
 const permission=deferred(),h=harness({granted:false,permission});await h.mount();let start;
 try{
  await Renderer.act(async()=>{start=h.recorder.start()});
  await Renderer.act(async()=>{h.background();permission.resolve({granted:false});await start});assert.match(h.recorder.error,/Microphone access was blocked/);assert.equal(h.recorder.status,'idle');assert.equal(h.calls.records,0);
 }finally{await h.unmount()}
});
test('an inactive chat reports why recording cannot start rather than silently dropping the tap',async()=>{
 const h=harness();await h.mount();try{
  await Renderer.act(async()=>{h.scope.setActive(false);await h.recorder.start()});assert.equal(h.recorder.status,'idle');assert.match(h.recorder.error,/Return to this chat/);assert.equal(h.calls.requests,0);assert.equal(h.calls.records,0);
 }finally{await h.unmount()}
});
test('discarding an interrupted native recorder does not leave a false send error',async()=>{
 const h=harness({stopError:true});await h.mount();try{
  await Renderer.act(async()=>h.recorder.start());await Renderer.act(async()=>h.recorder.cancel());assert.equal(h.recorder.status,'idle');assert.equal(h.recorder.completed,null);assert.equal(h.recorder.error,null);assert.equal(h.calls.modes.at(-1).allowsRecording,false);
 }finally{await h.unmount()}
});
