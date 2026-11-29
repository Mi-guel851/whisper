const { test }=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const React=require('react');
const Renderer=require('react-test-renderer');
const compile=require('./helpers/load-tsx.cjs');
const load=(file,mocks)=>compile(file,{react:React,'react/jsx-runtime':require('react/jsx-runtime'),...mocks});
const root=path.resolve(__dirname,'../..');
const presentation=load(path.join(root,'shared/viewOncePresentation.ts'),{});
globalThis.IS_REACT_ACT_ENVIRONMENT=true;

test('photo and voice share compact unopened, busy and consumed labels',()=>{
 for(const [kind,label,opened]of[['photo','Photo','Opened'],['voice','Voice message','Played']]){
  assert.equal(presentation.viewOncePresentation(kind).label,label);
  assert.equal(presentation.viewOncePresentation(kind,{opened:true}).label,opened);
  assert.equal(presentation.viewOncePresentation(kind,{loading:true}).label,'Opening…');
  assert.equal(presentation.viewOncePresentation(kind,{sending:true}).label,'Sending…');
 }
});

test('web and native labels keep the same small footprint and opened numeral disappears',async()=>{
 const {ViewOnceContent:Web}=load(path.join(root,'components/chat/ViewOnceContent.tsx'),{'@/shared/viewOncePresentation':presentation});
 const {ViewOnceContent:Native}=load(path.join(root,'whisper-native/components/ViewOnceContent.tsx'),{
  'react-native':{View:'View',Text:'Text',StyleSheet:{create:x=>x}},
  './ViewOnceMark':{ViewOnceMark:'OnceMark'},'../../shared/viewOncePresentation':presentation,
 });
 for(const kind of ['photo','voice']){
  let a,b;
  await Renderer.act(async()=>{a=Renderer.create(React.createElement(Web,{kind}));b=Renderer.create(React.createElement(Native,{kind,color:'#d8f3e8'}))});
  const webClass=a.root.findAllByType('span')[0].props.className;
  const nativeStyle=b.root.findAllByType('View')[0].props.style[0];
  assert.match(webClass,/min-w-\[128px\]/);assert.equal(nativeStyle.minWidth,128);assert.equal(nativeStyle.minHeight,28);
  assert.equal(b.root.findByType('OnceMark').props.color,'#d8f3e8');assert.equal(a.root.findAllByType('path').length,1);
  await Renderer.act(async()=>{a.update(React.createElement(Web,{kind,opened:true}));b.update(React.createElement(Native,{kind,opened:true,color:'#d8f3e8'}))});
  assert.equal(a.root.findAllByType('path').length,0);assert.equal(b.root.findByType('OnceMark').props.opened,true);
  assert.equal(b.root.findAllByType('View')[0].props.style[0],nativeStyle);
  assert.match(a.root.findAllByType('span')[0].props.className,/min-w-\[128px\]/);
  assert.equal(b.root.findByType('Text').props.children,kind==='photo'?'Opened':'Played');
  await Renderer.act(async()=>{a.unmount();b.unmount()});
 }
});

test('web view-once playback stays compact, claims once and cannot replay after ending',async()=>{
 let claims=0;const audios=[],revoked=[];
 const previousAudio=global.Audio,previousRevoke=URL.revokeObjectURL;
 global.Audio=class{
  constructor(url){this.url=url;this.paused=true;this.currentTime=0;this.duration=14;audios.push(this)}
  async play(){this.paused=false;this.onplay?.()}pause(){this.paused=true;this.onpause?.()}
 };
 URL.revokeObjectURL=url=>revoked.push(url);
 const {ViewOnceContent}=load(path.join(root,'components/chat/ViewOnceContent.tsx'),{'@/shared/viewOncePresentation':presentation});
 const {VoicePlayer}=load(path.join(root,'components/chat/VoicePlayer.tsx'),{
  './ViewOnceContent':{ViewOnceContent},'lucide-react':{Play:'Play',Pause:'Pause',Loader2:'Loader',Mic:'Mic'},
  '@/lib/supabase/client':{supabase:{storage:{from(){throw Error('view once must use its claim endpoint')}}}},
 });
 let tree;
 try{
  await Renderer.act(async()=>{tree=Renderer.create(React.createElement(VoicePlayer,{messageId:'voice',audioPath:'private',durationMs:14000,isMe:false,isViewOnce:true,viewedAt:null,onRequestViewOnce:async()=>{claims++;return 'blob:once'}}))});
  assert.equal(audios.length,0);assert.equal(tree.root.findAll(n=>n.props.role==='slider').length,0);
  await Renderer.act(async()=>{await tree.root.findByType('button').props.onClick()});assert.equal(claims,1);assert.equal(audios.length,1);
  assert.equal(tree.root.findAll(n=>n.props.role==='slider').length,0);
  await Renderer.act(async()=>{audios[0].onended()});
  assert.equal(tree.root.findByType('button').props.disabled,true);assert.ok(revoked.includes('blob:once'));
  assert.equal(tree.root.findByType(ViewOnceContent).props.opened,true);
 }finally{
  if(tree)await Renderer.act(async()=>tree.unmount());global.Audio=previousAudio;URL.revokeObjectURL=previousRevoke;
 }
});

test('native view-once audio never renders a waveform and stays consumed after playback',async()=>{
 let callback,consumed=0,created=0;const Context=React.createContext(null);
 const {VoiceNotePlayer}=load(path.join(root,'whisper-native/components/VoiceNotePlayer.tsx'),{
  '@/lib/voiceNoteProximity':{useVoiceNoteProximity(){}},
  '@/lib/bubbleContrast':{readableBubble:()=>({ink:'#fff'})},
  '@/lib/voicePlaybackFocus':{takeVoicePlayback(){},releaseVoicePlayback(){},consumeVoiceAutoplay:()=>false,isVoicePlaybackCallActive:()=>false},
  './chat/MediaScope':{ChatMediaScopeContext:Context},
  '@/lib/localFirst/media':{localMedia:async()=>null,currentMediaOwner:()=>null},'@/lib/voiceNoteProximity':{useVoiceNoteProximity(){}},'@/components/BrandIcon':{BrandIonicons:'Icon'},'@/components/ViewOnceMark':{ViewOnceMark:'OnceMark'},
  '@/components/ViewOnceContent':{ViewOnceContent:'OnceContent'},
  'react-native':{View:'View',Text:'Text',Pressable:'Pressable',StyleSheet:{create:x=>x}},
  '@/components/Spinner':{Spinner:'Spinner'},'./Waveform':{Waveform:'Waveform'},
  '@/lib/format':{formatDuration:String},'@/lib/theme':{COLORS:{background:'#fff',purple:'#7c3aed',text:'#111'},GLASS:{},useStyles:make=>make()},
  '@/lib/audioPlayer':{waitForAudioPlayerLoad:async()=>{},releaseAudioPlayer(){}},
  'expo-audio':{setAudioModeAsync:async()=>{},createAudioPlayer:()=>{created++;return{
   isLoaded:true,duration:2,currentTime:0,currentStatus:{isLoaded:true,duration:2,currentTime:0},
   addListener:(name,fn)=>{callback=fn;return{remove(){}}},play(){},pause(){},setPlaybackRate(){},async seekTo(){}
  }}},
 });
 let tree;
 try{
  await Renderer.act(async()=>{tree=Renderer.create(React.createElement(VoiceNotePlayer,{uri:'file://claimed',viewOnce:true,durationMs:2000,peaks:[],onConsumed:()=>consumed++}))});
  assert.equal(created,0);assert.equal(tree.root.findAllByType('Waveform').length,0);
  await Renderer.act(async()=>{await tree.root.findByType('Pressable').props.onPress()});assert.equal(created,1);
  assert.equal(tree.root.findAllByType('Waveform').length,0);
  await Renderer.act(async()=>callback({isLoaded:true,duration:2,currentTime:2,didJustFinish:true}));
  assert.equal(consumed,1);assert.equal(tree.root.findByType('OnceContent').props.opened,true);
  assert.equal(tree.root.findByType('Pressable').props.disabled,true);
  await Renderer.act(async()=>{await tree.root.findByType('Pressable').props.onPress()});assert.equal(created,1);assert.equal(consumed,1);
 }finally{if(tree)await Renderer.act(async()=>tree.unmount())}
});

test('view-once frame corners match for both directions and survive a consumed state',()=>{
 const incoming=presentation.viewOnceCorners(false),outgoing=presentation.viewOnceCorners(true);
 assert.equal(incoming.borderTopLeftRadius,4);assert.equal(outgoing.borderTopRightRadius,4);
 assert.equal(incoming.borderBottomLeftRadius,12);assert.equal(outgoing.borderBottomRightRadius,12);
 assert.equal(presentation.viewOnceCorners(false),incoming,'the frame does not change when its contents become Opened');
});
