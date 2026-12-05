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
  /* The backdrop's fade is Reanimated now, not core `Animated`. The fake below
     records every `withTiming` call so the tests can still drive completion
     explicitly — including the stale-completion case, which is the whole reason
     the completion callback is the only thing allowed to unmount the layer. */
  const env={foreground:true,reduced:true,platform:{OS:'android',Version:35}},animations=[];
  class Value{constructor(value){this.value=value}setValue(value){this.value=value}stopAnimation(){}}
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
    'react-native':{Platform:env.platform,StyleSheet:{create:x=>x,absoluteFill:{},absoluteFillObject:{}} ,View:'View'},
    'react-native-reanimated':reanimated,'react-native-worklets':{__esModule:true},
    '@/components/ui/useReducedMotion':{useReducedMotion:()=>env.reduced},
    '@/lib/safeBlur':{BlurView:'BlurSurface'},
    '@/lib/blur':{BLUR_REDUCTION:4,popupScrim:dark=>dark?'rgba(2,2,10,0.24)':'rgba(22,23,44,0.12)'},
    '@/lib/useForegroundSurface':{useForegroundSurface:()=>env.foreground},
    '@/lib/theme':{GLASS:{tint:'light'},useStyles:fn=>fn()},
  });
  const target={current:{nativeTarget:true}};
  return {env,animations,target,Host:PopupBackdropHost,element:()=>React.createElement(PopupBackdropHost,{target})};
}
async function silence(run){const saved=console.error;console.error=()=>{};try{await run()}finally{console.error=saved}}
test('nested popup leases publish only the first open and final close; cleanup is idempotent',()=>{
  let changes=0;const stop=policy.subscribePopupBackdrop(()=>changes++);
  const first=policy.retainPopupBackdrop(),second=policy.retainPopupBackdrop();assert.equal(changes,1);assert.equal(policy.hasPopupBackdrop(),true);
  first();first();assert.equal(changes,1);assert.equal(policy.hasPopupBackdrop(),true);
  second();second();assert.equal(changes,2);assert.equal(policy.hasPopupBackdrop(),false);stop();
});
test('one real page target and native blur serve two simultaneous popups; no blur while closed',async()=>silence(async()=>{
  const h=harness();let tree,first,second;
  try{
    await Renderer.act(async()=>tree=Renderer.create(h.element()));assert.equal(tree.root.findAllByType('BlurSurface').length,0);
    await Renderer.act(async()=>{first=policy.retainPopupBackdrop();second=policy.retainPopupBackdrop()});
    const surfaces=tree.root.findAllByType('BlurSurface');assert.equal(surfaces.length,1);assert.equal(surfaces[0].props.blurTarget,h.target);assert.equal(surfaces[0].props.allowLiveBlur,true);assert.equal(surfaces[0].props.intensity,14);
    assert.equal(tree.root.findByType('AnimatedView').props.pointerEvents,'none');
    await Renderer.act(async()=>first());assert.equal(tree.root.findAllByType('BlurSurface').length,1);
    await Renderer.act(async()=>second());assert.equal(tree.root.findAllByType('BlurSurface').length,0);
  }finally{first?.();second?.();if(tree)await Renderer.act(async()=>tree.unmount())}
}));
test('older Android and backgrounded apps do not allocate blur; foreground reattaches it to the page',async()=>silence(async()=>{
  const h=harness();h.env.platform.Version=30;let tree,release;
  try{
    await Renderer.act(async()=>{release=policy.retainPopupBackdrop();tree=Renderer.create(h.element())});
    assert.equal(tree.root.findAllByType('BlurSurface').length,0);assert.equal(tree.root.findAllByType('View').length,1);
    h.env.platform.Version=35;h.env.foreground=false;await Renderer.act(async()=>tree.update(h.element()));assert.equal(tree.root.findAllByType('BlurSurface').length,0);
    h.env.foreground=true;await Renderer.act(async()=>tree.update(h.element()));assert.equal(tree.root.findAllByType('BlurSurface').length,1);
    assert.equal(policy.supportsPopupBlur('ios','18.0'),true);assert.equal(policy.supportsPopupBlur('android',28),false);
  }finally{release?.();if(tree)await Renderer.act(async()=>tree.unmount())}
}));
test('stale native fade completions cannot remove a reopened backdrop',async()=>silence(async()=>{
  const h=harness();h.env.reduced=false;let tree,release;
  try{
    await Renderer.act(async()=>tree=Renderer.create(h.element()));
    await Renderer.act(async()=>{release=policy.retainPopupBackdrop()});
    /* The fade is driven by Reanimated's native timing driver, so the driver
       flag is no longer a prop we pass — the layer must simply be animating. */
    assert.ok(h.animations.length>0,'the backdrop fade is scheduled through Reanimated');
    await Renderer.act(async()=>release());const closing=h.animations.at(-1);
    await Renderer.act(async()=>{release=policy.retainPopupBackdrop()});
    await Renderer.act(async()=>closing.callback(true));assert.equal(tree.root.findAllByType('BlurSurface').length,1);
  }finally{release?.();if(tree)await Renderer.act(async()=>tree.unmount())}
}));
test('hidden and unmounted popup markers release the shared backdrop',async()=>silence(async()=>{
  let tree;
  try{
    await Renderer.act(async()=>tree=Renderer.create(React.createElement(PopupBackdrop,{active:false})));assert.equal(policy.hasPopupBackdrop(),false);
    await Renderer.act(async()=>tree.update(React.createElement(PopupBackdrop,{active:true})));assert.equal(policy.hasPopupBackdrop(),true);
    await Renderer.act(async()=>tree.update(React.createElement(PopupBackdrop,{active:false})));assert.equal(policy.hasPopupBackdrop(),false);
  }finally{if(tree)await Renderer.act(async()=>tree.unmount());assert.equal(policy.hasPopupBackdrop(),false)}
}));
test('all card dialogs opt into the shared backdrop while full-screen pages keep their own surface',()=>{
  for(const path of ['components/Sheet.tsx','components/SocialFollowPrompt.tsx','components/AnnouncementPrompt.tsx','components/TermsModal.tsx','components/WhispersAi.tsx','components/BackgroundPresencePrompt.tsx','components/feed/HomeWindow.tsx','components/feed/PhotoContextMenu.tsx','components/ui/BeforeYouWhisperModal.tsx','components/ui/CountryPickerSheet.tsx','components/chat/ChatPrivacyNotice.tsx','app/(tabs)/dms.tsx']){
    const source=readFileSync(new URL('../'+path,import.meta.url),'utf8');assert.match(source,/<PopupBackdrop(?:\s|\/)/,path);assert.doesNotMatch(source,/<BlurView\b/,path+' has no redundant dialog blur');
  }
  const layout=readFileSync(new URL('../app/_layout.tsx',import.meta.url),'utf8');assert.match(layout,/<\/BlurTargetView>\s*<PopupBackdropHost target=\{appContentTarget\}/);
  for(const path of ['components/CoinReceiptSheet.tsx','components/TransferCoinsSheet.tsx','components/feed/FeedPostMenuSheet.tsx','components/feed/FeedAnalyticsSheet.tsx','components/chat/MyStickersPanel.tsx'])assert.match(readFileSync(new URL('../'+path,import.meta.url),'utf8'),/<Sheet\b/,path+' uses the shared dialog');
});
