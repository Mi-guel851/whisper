import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
const require=createRequire(import.meta.url);
const React=require('react'), Renderer=require('react-test-renderer');
const loadTsx=require('./helpers/load-tsx.cjs');
const policy=require('../lib/popupBackdrop.ts');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {PopupBackdrop}=loadTsx(fileURLToPath(new URL('../components/PopupBackdrop.tsx',import.meta.url)),{});
function harness(){
  const env={reduced:true,appState:'active',listeners:new Set()},animations=[];
  const reanimated={
    __esModule:true,
    default:{View:'AnimatedView',createAnimatedComponent:component=>component},
    useSharedValue:value=>({get value(){return value},set value(next){value=next}}),
    useAnimatedStyle:fn=>fn(),
    cancelAnimation:()=>{},
    runOnJS:fn=>fn,
    withTiming:(toValue,options,callback)=>{const record={toValue,options,callback};animations.push(record);return record},
  };
  const {PopupBackdropHost}=loadTsx(fileURLToPath(new URL('../components/PopupBackdropHost.tsx',import.meta.url)),{
    'react-native':{StyleSheet:{create:x=>x,absoluteFill:{position:'absolute',top:0,left:0,right:0,bottom:0}},
      AppState:{currentState:'active',addEventListener:(event,fn)=>{env.listeners.add(fn);return{remove:()=>env.listeners.delete(fn)}}}},
    'react-native-reanimated':reanimated,'react-native-worklets':{__esModule:true},
    '@/components/ui/useReducedMotion':{useReducedMotion:()=>env.reduced},
  });
  return {env,animations,Host:PopupBackdropHost,element:()=>React.createElement(PopupBackdropHost)};
}
async function silence(run){const saved=console.error;console.error=()=>{};try{await run()}finally{console.error=saved}}
test('the single scrim token is the WhatsApp/ChatGPT dim',()=>{
  assert.equal(policy.POPUP_SCRIM,'rgba(0,0,0,0.5)');
  assert.equal(policy.POPUP_SCRIM_OPACITY,0.5);
});
test('nested popup leases publish only the first open and final close; cleanup is idempotent',()=>{
  let changes=0;const stop=policy.subscribePopupBackdrop(()=>changes++);
  const first=policy.retainPopupBackdrop(),second=policy.retainPopupBackdrop();assert.equal(changes,1);assert.equal(policy.hasPopupBackdrop(),true);
  first();first();assert.equal(changes,1);assert.equal(policy.hasPopupBackdrop(),true);
  second();second();assert.equal(changes,2);assert.equal(policy.hasPopupBackdrop(),false);stop();
});
test('force-release drops every lease at once and stale releases stay harmless',()=>{
  const first=policy.retainPopupBackdrop(),second=policy.retainPopupBackdrop();
  policy.forceReleasePopupBackdrops();
  assert.equal(policy.hasPopupBackdrop(),false);
  first();second();policy.forceReleasePopupBackdrops();
  assert.equal(policy.hasPopupBackdrop(),false);
});
test('nested dialogs share one scrim layer and the last close removes it after the fade',async()=>silence(async()=>{
  const h=harness();let tree,first,second;
  try{
    await Renderer.act(async()=>tree=Renderer.create(h.element()));
    assert.equal(tree.root.findAllByType('AnimatedView').length,0);
    await Renderer.act(async()=>{first=policy.retainPopupBackdrop();second=policy.retainPopupBackdrop()});
    const layers=tree.root.findAllByType('AnimatedView');
    assert.equal(layers.length,1,'exactly one scrim, however many leases');
    assert.equal(layers[0].props.pointerEvents,'none','the scrim can never block touches');
    const flat=Object.assign({},...[].concat(layers[0].props.style));
    assert.equal(flat.backgroundColor,'rgba(0,0,0,0.5)');
    await Renderer.act(async()=>first());
    assert.equal(tree.root.findAllByType('AnimatedView').length,1);
    /* No animation completion is fired: the hard timer must still clear it. */
    await Renderer.act(async()=>second());
    await Renderer.act(async()=>{await new Promise(r=>setTimeout(r,80))});
    assert.equal(tree.root.findAllByType('AnimatedView').length,0,'scrim never persists after close');
  }finally{first?.();second?.();policy.forceReleasePopupBackdrops();if(tree)await Renderer.act(async()=>tree.unmount())}
}));
test('backgrounding force-clears a retained scrim',async()=>silence(async()=>{
  const h=harness();let tree,release;
  try{
    await Renderer.act(async()=>tree=Renderer.create(h.element()));
    await Renderer.act(async()=>{release=policy.retainPopupBackdrop()});
    assert.equal(tree.root.findAllByType('AnimatedView').length,1);
    await Renderer.act(async()=>{for(const fn of h.env.listeners)fn('background')});
    assert.equal(policy.hasPopupBackdrop(),false);
    assert.equal(tree.root.findAllByType('AnimatedView').length,0);
  }finally{release?.();policy.forceReleasePopupBackdrops();if(tree)await Renderer.act(async()=>tree.unmount())}
}));
test('rapid close and reopen retains only the current scrim',async()=>silence(async()=>{
  const h=harness();h.env.reduced=false;let tree,release;
  try{
    await Renderer.act(async()=>tree=Renderer.create(h.element()));
    await Renderer.act(async()=>{release=policy.retainPopupBackdrop()});
    await Renderer.act(async()=>release());
    await Renderer.act(async()=>{release=policy.retainPopupBackdrop()});
    assert.equal(tree.root.findAllByType('AnimatedView').length,1);
    await Renderer.act(async()=>{await new Promise(r=>setTimeout(r,340))});
    assert.equal(tree.root.findAllByType('AnimatedView').length,1,'reopen cancels the pending unmount');
  }finally{release?.();policy.forceReleasePopupBackdrops();if(tree)await Renderer.act(async()=>tree.unmount())}
}));
test('hidden and unmounted popup markers release the shared scrim',async()=>silence(async()=>{
  let tree;
  try{
    await Renderer.act(async()=>tree=Renderer.create(React.createElement(PopupBackdrop,{active:false})));assert.equal(policy.hasPopupBackdrop(),false);
    await Renderer.act(async()=>tree.update(React.createElement(PopupBackdrop,{active:true})));assert.equal(policy.hasPopupBackdrop(),true);
    await Renderer.act(async()=>tree.update(React.createElement(PopupBackdrop,{active:false})));assert.equal(policy.hasPopupBackdrop(),false);
  }finally{if(tree)await Renderer.act(async()=>tree.unmount());assert.equal(policy.hasPopupBackdrop(),false)}
}));
test('no popup host paints blur; blur stays inside chat',()=>{
  const host=readFileSync(new URL('../components/PopupBackdropHost.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(host,/<BlurView|<NativeBlurView|blurTargetTag=|from \"@\/lib\/safeBlur\"/,'host is scrim only');
  assert.match(host,/POPUP_SCRIM/);
  for(const path of ['components/Sheet.tsx','components/SpringModal.tsx','components/NativeSheet.tsx','components/MorphSheet.tsx','components/SocialFollowPrompt.tsx','components/AnnouncementPrompt.tsx','components/WhispersAi.tsx','components/BackgroundPresencePrompt.tsx','components/feed/HomeWindow.tsx','components/feed/PhotoContextMenu.tsx','components/ui/BeforeYouWhisperModal.tsx','components/ui/CountryPickerSheet.tsx','components/chat/ChatPrivacyNotice.tsx','components/TermsModal.tsx','components/ConnectionCeremony.tsx','screens/InboxScreen.tsx']){
    const source=readFileSync(new URL('../'+path,import.meta.url),'utf8');
    assert.doesNotMatch(source,/<BlurView\b|<NativeBlurView\b/,path+' has no popup blur overlay');
  }
  /* The chat long-press menu is the one allowlisted blur: it frosts its
     own conversation, inside chat. */
  assert.match(readFileSync(new URL('../components/chat/MessageActionMenu.tsx',import.meta.url),'utf8'),/<BlurView\b/);
  const layout=readFileSync(new URL('../app/_layout.tsx',import.meta.url),'utf8');
  assert.equal((layout.match(/<PopupBackdropHost/g)??[]).length,1,'one scrim host');
});
test('every popup surface dims through the single token, never a stacked film',()=>{
  const sheet=readFileSync(new URL('../components/Sheet.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(sheet,/backdropOpacity=\{/,'sheet adds no second dim over the scrim');
  const nativeSheet=readFileSync(new URL('../components/NativeSheet.tsx',import.meta.url),'utf8');
  assert.match(nativeSheet,/backdropOpacity = POPUP_SCRIM_OPACITY/);
  const ceremony=readFileSync(new URL('../components/ConnectionCeremony.tsx',import.meta.url),'utf8');
  assert.match(ceremony,/backgroundColor: POPUP_SCRIM/);
  assert.match(ceremony,/backdrop=\{false\}/,'ceremony does not stack host + own dim');
  const drawer=readFileSync(new URL('../components/feed/drawerTokens.ts',import.meta.url),'utf8');
  assert.match(drawer,/DRAWER_SCRIM = "rgba\(0,0,0,0\.5\)"/);
});
