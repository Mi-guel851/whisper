const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
function compile(source,imports={},globals={}){const module={exports:{}};const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;vm.runInNewContext(`(function(require,module,exports){${code}})`,{console,setTimeout,clearTimeout,...globals})(id=>{if(id in imports)return imports[id];throw Error(id);},module,module.exports);return module.exports;}
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const nativeRequire=require('node:module').createRequire(path.join(root,'whisper-native/package.json')),React=nativeRequire('react'),Renderer=nativeRequire('react-test-renderer');global.IS_REACT_ACT_ENVIRONMENT=true;
const {createMediaScope}=compile(read('whisper-native/lib/mediaScope.ts'));
test('deferred queue isolates sync errors, rejected promises and throwing thenables without stranding later jobs',async()=>{
 const tasks=new Set(),warnings=[];
 const api=compile(read('whisper-native/lib/uiWork.ts'),{'./idleTask':{scheduleIdleTask:fn=>{tasks.add(fn);return{cancel:()=>tasks.delete(fn)}}}},{console:{warn:x=>warnings.push(x)}});let completed=0;
 api.scheduleUiWork(()=>{throw Error('private data');});api.scheduleUiWork(()=>Promise.reject(Error('private data')));api.scheduleUiWork(()=>({get then(){throw Error('private data')}}));api.scheduleUiWork(()=>completed++);
 while(tasks.size){const fn=tasks.values().next().value;tasks.delete(fn);assert.doesNotThrow(fn);}await flush();assert.equal(completed,1);assert.equal(warnings.length,3);assert.ok(warnings.every(w=>!w.includes('private data')));
});
test('media scopes release directly without React commits, isolate cleanup failure and retain no unsubscribed callback',()=>{
 let stopped=0;
 for(let i=0;i<10000;i++){const scope=createMediaScope(true),off=scope.subscribe(()=>stopped++);scope.setActive(false);scope.setActive(false);assert.equal(stopped,i+1);scope.setActive(true);off();scope.setActive(false);}
 const scope=createMediaScope(true);let later=0;scope.subscribe(()=>{throw Error('destroyed native object');});scope.subscribe(()=>later++);assert.doesNotThrow(()=>scope.setActive(false));assert.equal(later,1);
});
test('verification history is bounded while currently observed authors remain pinned',()=>{
 const {createVerifiedCache}=compile(read('whisper-native/lib/verifiedCore.ts')),kept=new Set(['active']);const cache=createVerifiedCache(600000,128,id=>kept.has(id));cache.set('active',true,0);
 for(let i=0;i<20000;i++)cache.set('history-'+i,true,i);assert.equal(cache.size(),128);assert.equal(cache.readStale('active'),true);assert.equal(cache.readStale('history-0'),null);
 // A successful authority response can still revoke a pinned badge.
 cache.apply(['active'],new Set(),20001);assert.equal(cache.readStale('active'),false);kept.clear();for(let i=0;i<130;i++)cache.set('last-'+i,false);assert.equal(cache.readStale('active'),null);
});
test('actual verification store bounds both maps and expiry scans only subscribed authors',async()=>{
 const core=compile(read('whisper-native/lib/verifiedCore.ts')),effects=[],timers=new Map();let token=0,dates=0;
 class CountedDate extends Date{constructor(...args){super(...args);dates++;}}
 const expiry=new Date(Date.now()+86400000).toISOString();
 const store=compile(read('whisper-native/lib/verified.ts')+'\nexports.stats=()=>({cache:cache.size(),records:badgeRecords.size});',{
  react:{useState:v=>[typeof v==='function'?v():v,()=>{}],useEffect:fn=>effects.push(fn)},'./supabase':{supabase:{}},'./verifiedCore':core,
  './verification':{fetchVerifiedAuthorBadgeRecords:async ids=>new Map(ids.map(id=>[id,{type:'blue',expiresAt:expiry}]))},
 },{Date:CountedDate,setInterval:(fn,ms)=>{timers.set(++token,{fn,ms});return token;},clearInterval:id=>timers.delete(id)});
 store.useVerifiedBadgeType('active');const off=effects[0]();await store.ensureVerified(['active']);await store.ensureVerified(Array.from({length:20000},(_,i)=>'author-'+i));
 assert.ok(store.stats().cache<=4096);assert.ok(store.stats().records<=4096);assert.equal(store.verifiedBadgeType('active'),'blue');
 const before=dates;[...timers.values()].find(t=>t.ms===1000).fn();assert.ok(dates-before<=3,'expiry must not scan 4096 history rows');off();assert.equal(timers.size,0);
});
function playerHarness({once=false,mode=Promise.resolve()}={}){
 const scope=createMediaScope(true),Context=React.createContext(null),players=[],released=new WeakSet();let consumed=0;
 const actualAudio=compile(read('whisper-native/lib/audioPlayer.ts'));
 const mocks={
  react:React,'react/jsx-runtime':nativeRequire('react/jsx-runtime'),'./chat/MediaScope':{ChatMediaScopeContext:Context},
  '@/components/BrandIcon':{BrandIonicons:'Icon'},'@/components/ViewOnceMark':{ViewOnceMark:'Once'},
  'react-native':{Pressable:'Pressable',Text:'Text',View:'View',StyleSheet:{create:v=>v}},'./Waveform':{Waveform:'Waveform'},'@/components/Spinner':{Spinner:'Spinner'},
  '@/lib/theme':{COLORS:{text:'#eee',muted:'#aaa'},GLASS:{buttonSecondary:{bg:'#222'}},useStyles:fn=>fn()},'@/lib/format':{formatDuration:()=> '0:01'},'@/lib/audioPlayer':actualAudio,
  'expo-audio':{setAudioModeAsync:()=>mode,createAudioPlayer(){const player={isLoaded:true,currentStatus:{isLoaded:true,didJustFinish:false},duration:10,currentTime:0,plays:0,removed:0,listenerRemoved:0,addListener(_,fn){this.callback=fn;return{remove:()=>this.listenerRemoved++};},play(){this.plays++;},remove(){this.removed++;},seekTo:async()=>{},pause(){}};players.push(player);return player;}},
 };
 const {VoiceNotePlayer}=compile(read('whisper-native/components/VoiceNotePlayer.tsx'),mocks);
 return{scope,players,consumed:()=>consumed,async mount(){let view;await Renderer.act(async()=>{view=Renderer.create(React.createElement(Context.Provider,{value:scope},React.createElement(VoiceNotePlayer,{uri:'file:///private/audio.m4a',durationMs:1000,peaks:[],viewOnce:once,onConsumed:()=>consumed++})));});return view;}};
}
test('a retained normal voice player releases native resources on blur and does not autoplay on return',async()=>{
 const h=playerHarness(),view=await h.mount();try{
  await Renderer.act(async()=>{await view.root.findByType('Pressable').props.onPress();});assert.equal(h.players.length,1);assert.equal(h.players[0].plays,1);
  await Renderer.act(async()=>h.scope.setActive(false));assert.equal(h.players[0].removed,1);assert.equal(h.players[0].listenerRemoved,1);assert.equal(h.consumed(),0);
  await Renderer.act(async()=>h.scope.setActive(true));assert.equal(h.players.length,1);await Renderer.act(async()=>{await view.root.findByType('Pressable').props.onPress();});assert.equal(h.players.length,2);assert.equal(h.players[1].plays,1);
 }finally{await Renderer.act(async()=>view.unmount());}assert.ok(h.players.every(p=>p.removed===1));
});
test('claimed view-once voice is consumed on focus loss even without allocating an idle player',async()=>{
 const h=playerHarness({once:true}),view=await h.mount();try{await Renderer.act(async()=>h.scope.setActive(false));assert.equal(h.players.length,0);assert.equal(h.consumed(),1);await Renderer.act(async()=>h.scope.setActive(true));assert.equal(view.root.findAllByType('Pressable').length,0);}finally{await Renderer.act(async()=>view.unmount());}assert.equal(h.consumed(),1);
});
test('a pending audio-mode setup cannot resurrect a player after a quick blur and refocus',async()=>{
 const mode=deferred(),h=playerHarness({mode:mode.promise}),view=await h.mount();let pending;try{
  await Renderer.act(async()=>{pending=view.root.findByType('Pressable').props.onPress();await flush();});await Renderer.act(async()=>{h.scope.setActive(false);h.scope.setActive(true);});await Renderer.act(async()=>{mode.resolve();await pending;});assert.equal(h.players.length,0);assert.equal(view.root.findAllByProps({accessibilityLabel:'Play voice note'}).length,1);
 }finally{await Renderer.act(async()=>view.unmount());}
});
function thumbnailHarness(){
 const calls=[],deleted=[],results=[],current={value:null};
 const {useEditorThumbnail}=compile(read('whisper-native/lib/useEditorThumbnail.ts'),{react:React,'expo-file-system/legacy':{deleteAsync:async uri=>deleted.push(uri)},'./prepareEditorImage':{prepareEditorImage(...args){const job=deferred();calls.push(args);results.push(job);return job.promise;}}});
 function Probe(props){current.value=useEditorThumbnail(props.uri,props.width,props.height,props.enabled);return null;}
 return{Probe,current,calls,deleted,results};
}
test('filter tiles use a bounded source only on demand; closing and reopening cannot show a deleted thumbnail',async()=>{
 const h=thumbnailHarness(),props={uri:'file:///working.jpg',width:2048,height:2048,enabled:false};let view;
 await Renderer.act(async()=>{view=Renderer.create(React.createElement(h.Probe,props));});try{
  assert.equal(h.calls.length,0);await Renderer.act(async()=>view.update(React.createElement(h.Probe,{...props,enabled:true})));assert.equal(h.calls[0][3],256);
  await Renderer.act(async()=>h.results[0].resolve({uri:'file:///thumb-a.jpg',width:256,height:256}));assert.equal(h.current.value.uri,'file:///thumb-a.jpg');await Renderer.act(async()=>view.update(React.createElement(h.Probe,props)));assert.deepEqual(h.deleted,['file:///thumb-a.jpg']);
  await Renderer.act(async()=>view.update(React.createElement(h.Probe,{...props,enabled:true})));assert.equal(h.current.value,null);await Renderer.act(async()=>view.update(React.createElement(h.Probe,props)));await Renderer.act(async()=>h.results[1].resolve({uri:'file:///cancelled.jpg',width:256,height:256}));assert.ok(h.deleted.includes('file:///cancelled.jpg'));assert.equal(h.current.value,null);
 }finally{await Renderer.act(async()=>view.unmount());}
});
test('small original photos are never deleted when thumbnail preparation reuses the original URI',async()=>{
 const h=thumbnailHarness();let view;await Renderer.act(async()=>{view=Renderer.create(React.createElement(h.Probe,{uri:'file:///original.jpg',width:64,height:64,enabled:true}));});await Renderer.act(async()=>h.results[0].resolve({uri:'file:///original.jpg',width:64,height:64}));await Renderer.act(async()=>view.unmount());assert.equal(h.deleted.length,0);
});
test('protected photo viewer closes once on background and releases its AppState listener',async()=>{
 const events=new Set();let closed=0;
 const {PhotoViewer}=compile(read('whisper-native/components/chat/PhotoViewer.tsx'),{
  react:React,'react/jsx-runtime':nativeRequire('react/jsx-runtime'),'react-native':{Modal:'Modal',Pressable:'Pressable',Text:'Text',View:'View',StyleSheet:{create:v=>v},AppState:{currentState:'active',addEventListener:(_,fn)=>{events.add(fn);return{remove:()=>events.delete(fn)};}}},
  'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:0,bottom:0})},'@/lib/theme':{COLORS:{}},'@/lib/useProtectedImage':{useProtectedImage:()=>({ready:true})},'@/components/BrandIcon':{BrandIonicons:'Icon'},'@/components/LoadingImage':{LoadingImage:'Image'},
 });let view;await Renderer.act(async()=>{view=Renderer.create(React.createElement(PhotoViewer,{uri:'file:///private/photo.jpg',onClose:()=>closed++}));});await Renderer.act(async()=>{for(const fn of events){fn('inactive');fn('background');}});assert.equal(closed,1);await Renderer.act(async()=>view.unmount());assert.equal(events.size,0);
});
test('editor previews never fall back to full-size photo bytes, and native Paste lifetime belongs to its focused composer',()=>{
 const editor=read('whisper-native/components/chat/PhotoSendPreview.tsx'),panel=editor.slice(editor.indexOf('{mode === "filters" ? ('),editor.indexOf('{/* Filters expander'));assert.match(panel,/href=\{filterThumbnail.uri\}/);assert.doesNotMatch(panel,/photo.uri|baseUri|dims\.w|dims\.h/);assert.match(editor,/ExpoImage.prefetch\(source.uri\).catch/);
 const chat=read('whisper-native/app/conversation.tsx'),composer=chat.slice(chat.indexOf('const ComposerRow = memo'));assert.match(composer,/return \(\) => \{ subscription.remove\(\); NativeModules.WhisperComposerPaste\?\.stop\?\.\(\); \}/);assert.doesNotMatch(chat.slice(0,chat.indexOf('const ComposerRow = memo')),/subscription.remove\(\); NativeModules.WhisperComposerPaste/);assert.match(chat,/activeConversationRef.current !== conversationId \|\| !isScreenActive\(\)/);
});
function recorderHarness({permission=Promise.resolve({granted:true}),prepare=Promise.resolve(),stopResult=Promise.resolve()}={}){
 const scope=createMediaScope(true),timers=new Map();let tick=0,records=0,stops=0,prepares=0,recording=false,current;
 const recorder={uri:'file:///draft.m4a',getStatus:()=>({canRecord:true,isRecording:recording,durationMillis:recording?1200:0,metering:-20}),prepareToRecordAsync:async()=>{prepares++;await prepare;},record(){records++;recording=true;},async stop(){stops++;await stopResult;recording=false;},pause(){recording=false;}};
 const {useVoiceRecorder}=compile(read('whisper-native/lib/useVoiceRecorder.ts'),{
  react:React,'react-native':{Platform:{OS:'android',select:choices=>choices.android??choices.default}},'expo-audio':{AudioQuality:{HIGH:1},IOSOutputFormat:{MPEG4AAC:'aac'},requestRecordingPermissionsAsync:()=>permission,setAudioModeAsync:async()=>{},useAudioRecorder:()=>recorder},
  'react-native-reanimated':{useSharedValue:value=>React.useRef({value}).current,withSpring:value=>value},'@/lib/errors':{safeErrorMessage:(_e,message)=>message},
 },{setInterval:fn=>{timers.set(++tick,fn);return tick;},clearInterval:id=>timers.delete(id)});
 function Probe(){current=useVoiceRecorder(scope);return null;}
 return{scope,timers,get api(){return current;},counts:()=>({records,stops,prepares}),async mount(){let view;await Renderer.act(async()=>{view=Renderer.create(React.createElement(Probe));});return view;}};
}
test('retained recording stops sampling on blur and keeps its completed local draft',async()=>{
 const h=recorderHarness(),view=await h.mount();try{await Renderer.act(async()=>h.api.start());assert.equal(h.counts().records,1);assert.equal(h.timers.size,1);await Renderer.act(async()=>h.scope.setActive(false));assert.equal(h.counts().stops,1);assert.equal(h.timers.size,0);assert.equal(h.api.completed.uri,'file:///draft.m4a');await Renderer.act(async()=>h.scope.setActive(true));assert.equal(h.counts().records,1);}finally{await Renderer.act(async()=>view.unmount());}
});
test('permission granted after leaving a chat cannot start its microphone',async()=>{
 const permission=deferred(),h=recorderHarness({permission:permission.promise}),view=await h.mount();let pending;try{await Renderer.act(async()=>{pending=h.api.start();await flush();});await Renderer.act(async()=>h.scope.setActive(false));await Renderer.act(async()=>{permission.resolve({granted:true});await pending;});assert.equal(h.counts().prepares,0);assert.equal(h.counts().records,0);assert.equal(h.timers.size,0);}finally{await Renderer.act(async()=>view.unmount());}
});
test('recording blur, manual stop and unmount share one native finalization',async()=>{
 const stop=deferred(),h=recorderHarness({stopResult:stop.promise}),view=await h.mount();await Renderer.act(async()=>h.api.start());let pending;await Renderer.act(async()=>{h.scope.setActive(false);pending=h.api.stop();await flush();});assert.equal(h.counts().stops,1);await Renderer.act(async()=>view.unmount());stop.resolve();await pending;await flush();assert.equal(h.counts().stops,1);assert.equal(h.timers.size,0);
});
test('live feed-view counters unsubscribe and discard pending work when a retained feed loses focus',()=>{
 const source=read('whisper-native/screens/feed/PublicFeedScreen.tsx'),ast=ts.createSourceFile('feed.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let callback,call;
 function visit(n){if(ts.isCallExpression(n)&&n.expression.getText(ast)==='useFocusEffect'&&n.arguments[0]?.getText(ast).includes('"feed-views"')){call=n;callback=n.arguments[0].arguments[0].getText(ast);}ts.forEachChild(n,visit);}visit(ast);assert.ok(call,'subscription must use the focus lifecycle');
 let handler,removed=0,paints=0;const timers=new Set(),pending=new Map(),post={id:'post',view_count:1};
 const channel={on(_type,_filter,fn){handler=fn;return this;},subscribe(){return this;}};
 const setup=compile('module.exports='+callback,{}, {userId:'me',supabase:{channel:()=>channel,removeChannel:async()=>removed++},subscriptionTopic:x=>x,isScreenActive:()=>true,isUiWorkPaused:()=>false,postIndexRef:{current:new Map([['post',post]])},postsRef:{current:[post]},pendingViewUpdates:{current:pending},viewFlushTimer:{current:null},setPosts:()=>paints++,setAnalyticsPost:fn=>fn(null),setInterval:fn=>{timers.add(fn);return fn;},clearInterval:fn=>timers.delete(fn)});
 const off=setup();handler({new:{id:'post',view_count:2}});assert.equal(pending.size,1);assert.equal(timers.size,1);off();assert.equal(removed,1);assert.equal(pending.size,0);assert.equal(timers.size,0);assert.equal(paints,0);
});
