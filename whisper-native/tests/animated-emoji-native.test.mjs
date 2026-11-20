import assert from 'node:assert/strict';
import {test} from 'node:test';
import path from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const React=require('react'),Renderer=require('react-test-renderer');
const load=require('./helpers/load-tsx.cjs');
const {createLottiePlaybackBudget}=require('../../shared/lottiePlayback.ts');
const {createMessageVisibility}=require('../../shared/chatEmoji.ts');
const {createMediaScope}=require('../lib/mediaScope.ts');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
function harness(){
 let allowed=true,plays=0,resets=0,decoded=0;
 const listeners=new Set(),visibility=createMessageVisibility(),scope=createMediaScope(true);
 const Context=React.createContext({visibility,active:true}),Media=React.createContext(scope);
 const runtime={emojiPlaybackBudget:createLottiePlaybackBudget(),emojiPlaybackAllowed:()=>allowed,subscribeEmojiPlayback:fn=>{listeners.add(fn);return()=>listeners.delete(fn)}};
 const Lottie=React.forwardRef((props,ref)=>{React.useImperativeHandle(ref,()=>({play(){plays++},reset(){resets++}}));return React.createElement('Lottie',props)});
 const Component=load(path.resolve(import.meta.dirname,'../components/chat/AnimatedEmojiMessage.tsx'),{
  'react-native':{View:'View',Text:'Text',useWindowDimensions:()=>({width:390,height:844,fontScale:1,scale:3})},'lottie-react-native':Lottie,
  '../../lib/nativeEmojiSource':{nativeEmojiSource:()=>{decoded++;return{layers:[]}}},
  '../../lib/emojiPlayback':runtime,'./EmojiPulse':{ChatEmojiContext:Context},'./MediaScope':{ChatMediaScopeContext:Media},
 }).default;
 const render=props=>React.createElement(Context.Provider,{value:{visibility,active:true}},React.createElement(Media.Provider,{value:scope},React.createElement(Component,props)));
 return{render,runtime,scope,visibility,disable(){allowed=false;runtime.emojiPlaybackBudget.stopAll();listeners.forEach(fn=>fn())},stats:()=>({plays,resets,decoded})};
}
test('native starts actual artwork only when visible; route blur resets native resource immediately',async()=>{
 const h=harness();let tree;
 await Renderer.act(async()=>{tree=Renderer.create(h.render({text:'😂',messageKey:'client',visibilityKey:'server'}))});
 assert.equal(tree.root.findAllByType('Lottie').length,0);assert.equal(h.stats().decoded,0);
 await Renderer.act(async()=>h.visibility.update(['server']));
 assert.equal(tree.root.findAllByType('Lottie').length,1);
 await Renderer.act(async()=>tree.root.findByType('Lottie').props.onAnimationLoaded());assert.equal(h.stats().plays,1);
 await Renderer.act(async()=>h.scope.setActive(false));assert.equal(h.stats().resets,1);assert.equal(h.runtime.emojiPlaybackBudget.stats().active,0);
 assert.equal(tree.root.findAllByType('Lottie').length,0);
 await Renderer.act(async()=>tree.unmount());assert.equal(h.stats().resets,1);
});
test('native keeps unsupported variants exact, caps three-emoji playback, and stops when disabled',async()=>{
 const h=harness();let tree;
 await Renderer.act(async()=>{tree=Renderer.create(h.render({text:'👍🏿',messageKey:'skin'}));h.visibility.update(['skin'])});
 assert.equal(h.stats().decoded,0);assert.equal(tree.root.findByProps({accessibilityLabel:'👍🏿'}).props.accessibilityLabel,'👍🏿');
 await Renderer.act(async()=>{tree.update(h.render({text:'😂😭❤️',messageKey:'triple'}));h.visibility.update(['triple'])});
 assert.equal(tree.root.findAllByType('Lottie').length,2);
 await Renderer.act(async()=>h.disable());assert.equal(tree.root.findAllByType('Lottie').length,0);assert.equal(h.runtime.emojiPlaybackBudget.stats().active,0);
 await Renderer.act(async()=>tree.unmount());
});
test('native completion returns the same static glyph and presentational previews never allocate a player',async()=>{
 const h=harness();let tree;
 await Renderer.act(async()=>{tree=Renderer.create(h.render({text:'😂',messageKey:'m',animate:false}));h.visibility.update(['m'])});
 assert.equal(h.stats().decoded,0);
 await Renderer.act(async()=>tree.update(h.render({text:'😂',messageKey:'m',animate:true})));
 await Renderer.act(async()=>tree.root.findByType('Lottie').props.onAnimationFinish(false));
 assert.equal(tree.root.findAllByType('Lottie').length,0);assert.equal(tree.root.findByProps({accessibilityLabel:'😂'}).props.accessibilityLabel,'😂');
 await Renderer.act(async()=>tree.unmount());
});
test('native late load callbacks cannot resurrect an offscreen player',async()=>{
 const h=harness();let tree;
 await Renderer.act(async()=>{tree=Renderer.create(h.render({text:'😂',messageKey:'late'}));h.visibility.update(['late'])});
 const loaded=tree.root.findByType('Lottie').props.onAnimationLoaded;
 await Renderer.act(async()=>h.visibility.update([]));
 await Renderer.act(async()=>loaded());assert.equal(h.stats().plays,0);
 assert.equal(h.runtime.emojiPlaybackBudget.stats().active,0);
 await Renderer.act(async()=>tree.unmount());
});
test('one native OS subscription gates players, cancels on background, and ignores a stale accessibility read',async()=>{
 const events={},pref=[];let registrations=0,enabled=true,resolveReduce;
 const runtime=load(path.resolve(import.meta.dirname,'../lib/emojiPlayback.ts'),{
  'react-native':{AppState:{currentState:'active',addEventListener:(key,fn)=>{registrations++;events.background=fn}},AccessibilityInfo:{addEventListener:(key,fn)=>{registrations++;events.reduce=fn},isReduceMotionEnabled:()=>new Promise(resolve=>{resolveReduce=resolve})}},
  './animatedEmojiPreference':{animatedEmojisEnabled:()=>enabled,subscribeAnimatedEmojiPreference:fn=>pref.push(fn)},
 });
 const unsub=runtime.subscribeEmojiPlayback(()=>{}),unsub2=runtime.subscribeEmojiPlayback(()=>{});
 assert.equal(registrations,2);assert.equal(runtime.emojiPlaybackAllowed(),false);
 events.reduce(true);resolveReduce(false);await Promise.resolve();assert.equal(runtime.emojiPlaybackAllowed(),false);
 events.reduce(false);assert.equal(runtime.emojiPlaybackAllowed(),true);
 let stopped=0;runtime.emojiPlaybackBudget.claim('native-background',()=>stopped++);
 events.background('background');assert.equal(stopped,1);assert.equal(runtime.emojiPlaybackBudget.stats().active,0);
 events.background('active');runtime.emojiPlaybackBudget.claim('native-preference',()=>stopped++);
 enabled=false;pref[0]();assert.equal(stopped,2);assert.equal(runtime.emojiPlaybackAllowed(),false);
 unsub();unsub2();
});
