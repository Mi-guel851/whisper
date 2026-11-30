const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const React=require('react'),Renderer=require('react-test-renderer'),load=require('./helpers/load-tsx.cjs');
const file=p=>path.resolve(__dirname,'..',p),noop=()=>{};
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return{resolve,promise}};
function voiceHarness(wait){
 const focus=load(file('lib/voicePlaybackFocus.ts'),{}),audio=load(file('lib/audioPlayer.ts'),{}),players=[];let maxActive=0;
 const Context=React.createContext(null);
 const module=load(file('components/VoiceNotePlayer.tsx'),{
  react:React,'react-native':{View:'View',Text:'Text',StyleSheet:{create:x=>x}},'@/components/SpringPressable':{SpringPressable:'Pressable'},
  '@/lib/net':{isOnline:()=>true},'@/lib/localFirst/media':{currentMediaOwner:()=>null},'@/lib/voiceNoteProximity':{useVoiceNoteProximity:noop},
  '@/lib/voicePlaybackFocus':focus,'./chat/MediaScope':{ChatMediaScopeContext:Context},'@/components/BrandIcon':{BrandIonicons:'Icon'},
  '@/components/ViewOnceMark':{ViewOnceMark:'Once'},'@/components/ViewOnceContent':{ViewOnceContent:'OnceContent'},'./Waveform':{Waveform:'Waveform'},
  '@/lib/format':{formatDuration:String},'@/components/Spinner':{Spinner:'Spinner'},
  '@/lib/theme':{COLORS:{text:'#fff',background:'#000'},GLASS:{},useStyles:()=>({})},
  '@/lib/audioPlayer':{...audio,waitForAudioPlayerLoad:p=>wait?.(p)??Promise.resolve()},
  'expo-audio':{setAudioModeAsync:async()=>{},createAudioPlayer:({uri})=>{
    const player={uri,isLoaded:true,duration:10,currentTime:0,currentStatus:{isLoaded:true,duration:10,currentTime:0},playing:false,removed:0,plays:0,pauses:0,seeks:[],callback:null,
      addListener(_name,fn){this.callback=fn;return{remove:noop}},
      pause(){this.playing=false;this.pauses++},remove(){this.removed++},
      play(){this.playing=true;this.plays++;maxActive=Math.max(maxActive,players.filter(p=>p.playing).length)},
      setPlaybackRate:noop,async seekTo(seconds){this.currentTime=seconds;this.seeks.push(seconds)},
    };players.push(player);return player;
  }},
 });
 return {...module,focus,players,get maxActive(){return maxActive}};
}
async function pair(h){let view;await Renderer.act(async()=>{view=Renderer.create(React.createElement(React.Fragment,null,...['a','b'].map(id=>React.createElement(h.VoiceNotePlayer,{key:id,uri:`file:///${id}.m4a`,messageId:id,durationMs:10000,peaks:[]}))))});return view;}
const plays=view=>view.root.findAllByType('Pressable').filter(n=>/^(Play|Pause) voice note$/.test(n.props.accessibilityLabel));
test('switching notes synchronously pauses the previous native player and resumes its saved position',async()=>{
 const h=voiceHarness();let view;const original=console.error;console.error=noop;
 try{view=await pair(h);await Renderer.act(async()=>plays(view)[0].props.onPress());h.players[0].currentTime=3.4;
  await Renderer.act(async()=>plays(view)[1].props.onPress());assert.equal(h.players[0].playing,false);assert.ok(h.players[0].pauses>0);assert.equal(h.players[1].playing,true);assert.equal(h.maxActive,1);
  await Renderer.act(async()=>plays(view)[0].props.onPress());assert.equal(h.players[1].playing,false);assert.equal(h.players[2].playing,true);assert.ok(h.players[2].seeks.includes(3.4));assert.equal(h.maxActive,1);
 }finally{await Renderer.act(async()=>view?.unmount());console.error=original}
});
test('a slow older voice load cannot steal playback from the most recently tapped note',async()=>{
 const held=deferred(),h=voiceHarness(p=>p.uri.includes('/a.')?held.promise:Promise.resolve());let view,first;const original=console.error;console.error=noop;
 try{view=await pair(h);await Renderer.act(async()=>{first=plays(view)[0].props.onPress();await new Promise(r=>setImmediate(r))});
  await Renderer.act(async()=>plays(view)[1].props.onPress());held.resolve();await Renderer.act(async()=>first);
  assert.equal(h.players[0].plays,0);assert.equal(h.players[1].playing,true);assert.equal(h.maxActive,1);
  h.focus.setVoicePlaybackCallActive(true);assert.equal(h.players[1].playing,false);
 }finally{await Renderer.act(async()=>view?.unmount());console.error=original}
});
test('seeking an idle note records progress without creating audio players',async()=>{
 const h=voiceHarness();let view;const original=console.error;console.error=noop;
 try{view=await pair(h);const seek=view.root.findAllByType('Pressable').find(n=>n.props.accessibilityLabel==='Seek voice note');
  await Renderer.act(async()=>seek.props.onPress({nativeEvent:{locationX:0.5}}));assert.equal(h.players.length,0);
  await Renderer.act(async()=>plays(view)[0].props.onPress());assert.ok(h.players[0].seeks.includes(5));assert.equal(h.players[0].playing,true);
 }finally{await Renderer.act(async()=>view?.unmount());console.error=original}
});
test('saved images receive a Whispers basename and cleanup never deletes the caller snapshot',async()=>{
 const calls=[],module=load(file('lib/namedWhisperExport.ts'),{'expo-file-system/legacy':{cacheDirectory:'file:///cache/',makeDirectoryAsync:async()=>{},copyAsync:async value=>calls.push(['copy',value]),deleteAsync:async uri=>calls.push(['delete',uri])}});
 const original='file:///cache/ReactNative-snapshot-image123.jpg';let saved;
 await module.withWhisperImageName(original,async uri=>{saved=uri;return{id:'gallery'}});
 assert.match(saved,/\/Whispers-[A-Za-z0-9T]+-\d+\.jpg$/);assert.equal(calls[0][1].from,original);assert.equal(calls[1][1],saved);
 await assert.rejects(module.withWhisperImageName(original,async()=>{throw Error('gallery refused')}),/gallery refused/);assert.equal(calls.filter(c=>c[0]==='delete').length,2);
});
test('post confirmation preserves previous rows, order and uniqueness even after a page supplied the real id',()=>{
 const api=load(file('lib/feedPublishCore.ts'),{}),rows=[{id:'pending-1'},{id:'old-a'},{id:'real'},{id:'old-b'}],post={id:'real',body:'posted'};
 assert.deepEqual(api.confirmPublishedPost(rows,'pending-1',post).map(p=>p.id),['real','old-a','old-b']);
 assert.deepEqual(api.confirmPublishedPost(rows.slice(1),'missing',post).map(p=>p.id),['old-a','real','old-b']);
 assert.deepEqual(api.confirmPublishedPost([{id:'old-a'}],'missing',post).map(p=>p.id),['real','old-a']);
});
test('the actual pending feed load cannot reset rows or ranking cursors after publishing',async()=>{
 const source=fs.readFileSync(file('screens/feed/PublicFeedScreen.tsx'),'utf8');const start=source.indexOf('  const load = useCallback(async (options:');const end=source.indexOf('  /** Explicit reset',start);
 assert.ok(start>0&&end>start);const held=deferred(),postsRef={current:[{id:'old-a',body:'a'},{id:'old-b',body:'b'}]},publishRevision={current:0};let applied=0;
 const pure=load(file('lib/feedPublishCore.ts'),{}),noop=()=>{},context={console,Date,Promise,useCallback:fn=>fn,
 beginObserveTiming:()=>0,recordObserveEvent:noop,feedRequest:{current:0},queryKeyRef:{current:'key'},feedCacheKey:'key',publishRevision,postsRef,postsQueryRef:{current:'key'},isOnline:()=>true,
 offset:60,userId:null,query:{sort:'new'},topic:null,search:'',historyOwner:'account',FEED_PAGE_SIZE:30,fetchFeedPage:()=>held.promise,
 setLoading:noop,setRefreshing:noop,setLoadingMore:noop,setFirstPaint:noop,setSkeletonScreen:noop,setPageError:noop,setHistoryAt:noop,setFeedLoadFailed:noop,setOffset:noop,setHasMore:noop,setPostsQueryKey:noop,
 recommendationCursor:{current:'keep-this-cursor'},seed:noop,markSaved:noop,applyRows:()=>{applied++},showToast:noop,
 refreshingRef:{current:false},pendingRefreshScroll:{current:false},canApplyFeedReset:pure.canApplyFeedReset,refreshedFeedRows:rows=>rows,reportReachable:noop,isTransportError:()=>false,
 };
 const code=ts.transpileModule(source.slice(start,end)+'\nglobalThis.load=load;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 vm.runInNewContext(code,context);const pending=context.load();publishRevision.current++;postsRef.current.unshift({id:'pending-1'});
 held.resolve({mode:'rpc',rows:[{id:'replacement'}],hasMore:true,recommendation:'new-ranking'});await pending;
 assert.equal(applied,0);assert.deepEqual(postsRef.current.map(p=>p.id),['pending-1','old-a','old-b']);assert.equal(context.recommendationCursor.current,'keep-this-cursor');
 await context.load();assert.equal(applied,1,'a fresh explicit reset still applies normally');
});

test('a delayed network claim cannot autoplay after another note was selected, and claim memory stays bounded',()=>{
 const focus=load(file('lib/voicePlaybackFocus.ts'),{}),scope={};let stops=0;
 const old=focus.beginVoiceClaim();focus.takeVoicePlayback(()=>{stops++});focus.rememberVoiceClaim('file://old',old);
 assert.equal(focus.consumeVoiceAutoplay(scope,'file://old'),false);assert.equal(stops,0);
 const latest=focus.beginVoiceClaim();assert.equal(stops,1);focus.rememberVoiceClaim('file://latest',latest);
 assert.equal(focus.consumeVoiceAutoplay(scope,'file://latest'),true);assert.equal(focus.consumeVoiceAutoplay(scope,'file://latest'),false);
 const evicted=focus.beginVoiceClaim();focus.rememberVoiceClaim('file://evicted',evicted);
 for(let i=0;i<200;i++)focus.rememberVoiceClaim(`file://pending-${i}`,focus.beginVoiceClaim());
 assert.equal(focus.consumeVoiceAutoplay(scope,'file://evicted'),false,'eviction cannot grant autoplay permission');
});
