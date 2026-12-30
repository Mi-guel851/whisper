import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import path from 'node:path';
import {reuseSet,reuseRecord,retainRecord} from '../lib/stableCollections.ts';
import {createLatestFrameTask} from '../lib/latestFrameTask.ts';
const require=createRequire(import.meta.url),React=require('react'),Renderer=require('react-test-renderer'),load=require('./helpers/load-tsx.cjs');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const file=p=>path.resolve(import.meta.dirname,'..',p);
test('unchanged collection snapshots retain identity while real changes remain observable',()=>{
 const set=new Set(['a','b']);assert.equal(reuseSet(set,new Set(['b','a'])),set);assert.notEqual(reuseSet(set,new Set(['a'])),set);
 const value={a:1,poll:[1,2]};assert.equal(reuseRecord(value,{a:1,poll:[1,2]}),value);assert.notEqual(reuseRecord(value,{a:2,poll:[1,2]}),value);
 assert.equal(retainRecord(value,()=>true),value);assert.deepEqual(retainRecord(value,key=>key==='a'),{a:1});assert.deepEqual(value,{a:1,poll:[1,2]});
});
test('ten thousand rapid requests allocate one frame; latest wins and disposal cancels work',()=>{
 const frames=new Map();let id=0,runs=0,last=-1;
 const task=createLatestFrameTask(fn=>{frames.set(++id,fn);return id},id=>frames.delete(id));
 for(let i=0;i<10000;i++)task.schedule(()=>{last=i;runs++});
 assert.equal(frames.size,1);[...frames.values()][0]();frames.clear();assert.equal(runs,1);assert.equal(last,9999);
 task.schedule(()=>runs++);task.cancel();assert.equal(frames.size,0);assert.equal(runs,1);
});
test('unrelated verification notifications do not commit a list render, but a real badge removal does',async()=>{
 const verified=load(file('lib/verified.ts'),{'./localFirst/account':{localAccount:()=>null},'./net':{isOnline:()=>true},'./verifiedSnapshot':{loadVerifiedSnapshot:async()=>new Map(),saveVerifiedSnapshot:async()=>{}},'./supabase':{supabase:{}},'./foregroundInterval':{armForegroundInterval:()=>()=>{}},'./verification':{fetchVerifiedAuthorBadgeRecords:async ids=>new Map(ids.filter(id=>id==='peer').map(id=>[id,{type:'blue',expiresAt:new Date(Date.now()+86400000).toISOString()}]))}});
 verified.rememberVerified('peer',true);let latest,commits=0,view;
 function Probe(){latest=verified.useVerifiedSet(['peer']);React.useLayoutEffect(()=>{commits++});return null;}
 try{
  await Renderer.act(async()=>{view=Renderer.create(React.createElement(Probe))});
  await Renderer.act(async()=>{await verified.ensureVerified(['peer'])});
  const previous=latest,at=commits;
  await Renderer.act(async()=>verified.rememberVerified('unrelated',true));assert.equal(latest,previous);assert.equal(commits,at);
  await Renderer.act(async()=>verified.rememberVerified('peer',false));assert.equal(latest.has('peer'),false);assert.ok(commits>at);
 }finally{await Renderer.act(async()=>view?.unmount());}
});
test('repeated identical feed hydration produces no extra list commit and preserves pending-like semantics',async()=>{
 let intents=[];
 const hook=load(file('lib/useFeedEngagement.ts'),{
  'expo-router':{useFocusEffect(){}},'./useScreenActive':{useScreenActive:()=>()=>true},
  '@/lib/session':{useSession:()=>({session:null})},'@/lib/toast':{useToast:()=>({showToast(){}})},
  '@/lib/feed':{},'@/lib/errors':{safeErrorMessage:()=>''},'@/lib/feedLocal':{},'@/lib/feedState':{},
  '@/lib/feedIntents':{FEED_LIKE_KIND:'feed.like',onFeedLikeReconciled:()=>()=>{}},
  '@/lib/intentQueue':{getIntents:()=>intents,hasPendingIntent:(_kind,id,owner)=>intents.some(intent=>intent.targetId===id&&intent.ownerId===owner),subscribeIntents:()=>()=>{},onIntentRollback:()=>()=>{},recordIntent(){}},
  '@/lib/net':{isOnline:()=>true},'@/lib/haptics':{vibrate(){}},'@/lib/supabase':{supabase:{}},
  './ownPosts':{subscribeOwnPosts:()=>()=>{}},
 });
 let state,commits=0,view;function Probe(){state=hook.useFeedEngagement('me');React.useLayoutEffect(()=>{commits++});return null;}
 const row={id:'p',like_count:3,viewer_liked:false,reply_count:0,has_image:false,poll_counts:[1,2],viewer_vote:0};
 try{
  await Renderer.act(async()=>{view=Renderer.create(React.createElement(Probe))});
  await Renderer.act(async()=>state.seed([row],'me'));
  const previous=state,at=commits;
  await Renderer.act(async()=>state.seed([{...row,poll_counts:[1,2]}],'me'));
  assert.equal(state.store,previous.store);assert.equal(commits,at,'identical hydration commits nothing');
  const sliceBefore=state.store.get('p');
  await Renderer.act(async()=>state.seed([{...row,like_count:4}],'me'));
  assert.equal(state.store.get('p').likeCount,4);assert.notEqual(state.store.get('p'),sliceBefore);
  assert.equal(commits,at,'a count change re-renders the card slice, not the screen');
  intents=[{kind:'feed.like',ownerId:'me',targetId:'p',desired:true}];
  await Renderer.act(async()=>state.seed([row],'me'));
  assert.equal(state.store.get('p').liked,true);assert.equal(state.store.get('p').likeCount,4,'server hydration does not undo an offline pending like');
  intents=[{kind:'feed.like',ownerId:'other',targetId:'p',desired:true}];
  await Renderer.act(async()=>state.seed([row],'me'));
  assert.equal(state.store.get('p').liked,false);assert.equal(state.store.get('p').likeCount,3,'another account pending action is excluded');
 }finally{await Renderer.act(async()=>view?.unmount());}
});
test('placeholder resources stop on native blur/background without a React render; one OS listener pair is shared',async()=>{
 const Context=React.createContext(undefined),os={},removes=[];let registrations=0,starts=0,stops=0,view;
 const app={currentState:'active',addEventListener:(_name,fn)=>{registrations++;os.app=fn;return{remove:()=>removes.push('app')}}};
 const hooks=load(file('lib/useFocusedAnimation.ts'),{'expo-router/react-navigation':{NavigationContext:Context},'react-native':{AppState:app,AccessibilityInfo:{isReduceMotionEnabled:async()=>false,addEventListener:(_name,fn)=>{registrations++;os.reduce=fn;return{remove:()=>removes.push('reduce')}}}}});
 const events=new Map();const nav={isFocused:()=>true,addListener:(key,fn)=>{const set=events.get(key)??new Set();events.set(key,set);set.add(fn);return()=>set.delete(fn)}};
 const start=()=>starts++,stop=()=>stops++;
 function Probe(){hooks.useFocusedAnimation(start,stop);return null;}
 try{
  await Renderer.act(async()=>{view=Renderer.create(React.createElement(Context.Provider,{value:nav},[React.createElement(Probe,{key:'a'}),React.createElement(Probe,{key:'b'})]))});
  assert.equal(registrations,2);assert.equal(starts,2);
  app.currentState='background';os.app('background');assert.equal(stops,2);
  app.currentState='active';os.app('active');assert.equal(starts,4);
  for(const blur of [...events.get('blur')])blur();assert.equal(stops,4);assert.equal(removes.length,2);
 }finally{await Renderer.act(async()=>view?.unmount());}
 assert.equal(events.get('blur').size,0);
});
test('startup placeholders can run without a mounted navigation context and stop for reduced motion',async()=>{
 const Context=React.createContext(undefined);let change,starts=0,stops=0,view;
 const hooks=load(file('lib/useFocusedAnimation.ts'),{'expo-router/react-navigation':{NavigationContext:Context},'react-native':{AppState:{currentState:'active',addEventListener:()=>({remove(){}})},AccessibilityInfo:{isReduceMotionEnabled:async()=>false,addEventListener:(_name,fn)=>{change=fn;return{remove(){}}}}}});
 const start=()=>starts++,stop=()=>stops++;function Probe(){hooks.useFocusedAnimation(start,stop);return null;}
 try{await Renderer.act(async()=>{view=Renderer.create(React.createElement(Probe))});assert.equal(starts,1);change(true);assert.equal(stops,1);}finally{await Renderer.act(async()=>view?.unmount());}
});
test('real spinner and shimmer components cancel their repeating native work when a retained screen blurs',async()=>{
 const Context=React.createContext(undefined),events=new Map();let repeats=0,cancels=0,view;
 const nav={isFocused:()=>true,addListener:(key,fn)=>{const values=events.get(key)??new Set();events.set(key,values);values.add(fn);return()=>values.delete(fn)}};
 const lifecycle=load(file('lib/useFocusedAnimation.ts'),{'expo-router/react-navigation':{NavigationContext:Context},'react-native':{AppState:{currentState:'active',addEventListener:()=>({remove(){}})},AccessibilityInfo:{isReduceMotionEnabled:async()=>false,addEventListener:()=>({remove(){}})}}});
 const motion={__esModule:true,default:{View:'AnimatedView'},Easing:{linear:()=>{}},useSharedValue:value=>React.useRef({value}).current,useAnimatedStyle:fn=>fn(),withTiming:value=>value,withRepeat:value=>{repeats++;return value},cancelAnimation:()=>cancels++};
 const mocks={'@/lib/useFocusedAnimation':lifecycle,'react-native':{View:'View',StyleSheet:{create:value=>value,absoluteFill:{}}},'react-native-reanimated':motion,'react-native-svg':{__esModule:true,default:'Svg',Circle:'Circle',Defs:'Defs',LinearGradient:'SvgGradient',Stop:'Stop'},'expo-linear-gradient':{LinearGradient:'Gradient'},'@/components/Logo':{BrandMark:()=>null,GhostMark:()=>null},'@/components/NotificationGhost':{NotificationGhost:()=>null},'@/lib/theme':{COLORS:{text:'#111'},GRADIENT_COLORS:['#123','#456']}};
 const {Spinner}=load(file('components/Spinner.tsx'),mocks),{Shimmer}=load(file('components/ui/Shimmer.tsx'),mocks);
 try{
  await Renderer.act(async()=>{view=Renderer.create(React.createElement(Context.Provider,{value:nav},[React.createElement(Spinner,{key:'spinner'}),React.createElement(Shimmer,{key:'shimmer'})]))});
  assert.equal(repeats,1,'an unmeasured shimmer does not run an invisible animation');
  await Renderer.act(async()=>view.root.findAllByType('View').find(node=>node.props.onLayout).props.onLayout({nativeEvent:{layout:{width:120}}}));
  assert.equal(repeats,2);
  const before=cancels;for(const blur of [...events.get('blur')])blur();assert.equal(cancels,before+2);
 }finally{await Renderer.act(async()=>view?.unmount());}
});
