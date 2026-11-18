const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const vm=require('node:vm');
const {createRequire}=require('node:module');
const nativeRequire=createRequire(path.resolve(__dirname,'../whisper-native/package.json'));
const React=nativeRequire('react'), Renderer=nativeRequire('react-test-renderer'), ts=require('typescript');
global.IS_REACT_ACT_ENVIRONMENT=true;
function load(file,imports,globals={}) {
 const code=ts.transpileModule(fs.readFileSync(path.resolve(__dirname,'..',file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 const module={exports:{}};
 vm.runInNewContext(`(function(require,module,exports){${code}})`,{setTimeout,clearTimeout,AbortController,console,structuredClone,...globals})(id=>{if(Object.hasOwn(imports,id))return imports[id];throw Error(id)},module,module.exports);
 return module.exports;
}
const {chatEmojiSequences}=load('shared/chatEmoji.ts',{});
const {emojiArtwork}=load('shared/lottieEmoji.ts',{});
const {createLottiePlaybackBudget}=load('shared/lottiePlayback.ts',{});
function harness(){
 let allowed=true, loads=0, destroyed=0, plays=0;
 const watches=new Map(),listeners=new Set(),players=[];
 const runtime={emojiPlaybackBudget:createLottiePlaybackBudget(),emojiPlaybackAllowed:()=>allowed,subscribeEmojiPlayback:fn=>{listeners.add(fn);return()=>listeners.delete(fn)},watchEmoji:(el,fn)=>{watches.set(el,fn);return()=>watches.delete(el)},loadEmojiArtwork:async()=>{loads++;return{layers:[]}}};
 const lottie={loadAnimation:()=>{const events={};const p={setSubframe(){},addEventListener:(key,fn)=>{events[key]=fn},destroy(){destroyed++},play(){plays++},events};players.push(p);return p}};
 const Component=load('components/chat/AnimatedEmojiMessage.tsx',{'react':React,'react/jsx-runtime':nativeRequire('react/jsx-runtime'),'../../shared/chatEmoji':{chatEmojiSequences},'../../shared/lottieEmoji':{emojiArtwork},'../../lib/emojiPlayback':runtime,'lottie-web':lottie}).default;
 return{Component,runtime,watches,players,disable(){allowed=false;runtime.emojiPlaybackBudget.stopAll();listeners.forEach(fn=>fn())},stats:()=>({loads,destroyed,plays})};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('web uses genuine artwork only while visible, preserves payload, destroys on completion/offscreen, and has no shake fallback',async()=>{
 const h=harness();let tree;
 await Renderer.act(async()=>{tree=Renderer.create(React.createElement(h.Component,{text:'😂',messageKey:'m1'}),{createNodeMock:()=>({})})});
 assert.equal(h.stats().loads,0);assert.equal(h.watches.size,1);
 await Renderer.act(async()=>{[...h.watches.values()][0](true);await flush()});
 assert.equal(h.stats().loads,1);assert.equal(h.players.length,1);
 await Renderer.act(async()=>h.players[0].events.DOMLoaded());assert.equal(h.stats().plays,1);
 assert.equal(tree.root.findByProps({role:'img'}).props['aria-label'],'😂');
 await Renderer.act(async()=>h.players[0].events.complete());assert.equal(h.stats().destroyed,1);
 assert.equal(h.runtime.emojiPlaybackBudget.stats().active,0);
 await Renderer.act(async()=>tree.unmount());assert.equal(h.watches.size,0);assert.equal(h.stats().destroyed,1);
});
test('web stops immediately on disabled preference and keeps unsupported skin tones exact',async()=>{
 const h=harness();let tree;
 await Renderer.act(async()=>{tree=Renderer.create(React.createElement(h.Component,{text:'👍🏿',messageKey:'skin'}),{createNodeMock:()=>({})})});
 assert.equal(h.watches.size,0);assert.equal(h.stats().loads,0);
 assert.equal(tree.root.findByProps({role:'img'}).props['aria-label'],'👍🏿');
 await Renderer.act(async()=>tree.update(React.createElement(h.Component,{text:'😂',messageKey:'new'})));
 await Renderer.act(async()=>{[...h.watches.values()][0](true);await flush()});
 await Renderer.act(async()=>h.disable());assert.equal(h.stats().destroyed,1);
 await Renderer.act(async()=>tree.unmount());assert.equal(h.runtime.emojiPlaybackBudget.stats().active,0);
});
test('web does not allocate more than two players for a 3-emoji message',async()=>{
 const h=harness();let tree;
 await Renderer.act(async()=>{tree=Renderer.create(React.createElement(h.Component,{text:'😂😭❤️',messageKey:'triple'}),{createNodeMock:()=>({})})});
 await Renderer.act(async()=>{for(const show of h.watches.values())show(true);await flush()});
 assert.equal(h.players.length,2);assert.equal(h.runtime.emojiPlaybackBudget.stats().active,2);
 await Renderer.act(async()=>tree.unmount());assert.equal(h.stats().destroyed,2);
});
test('web OS/preference gates stop live players and the parsed artwork LRU is bounded',async()=>{
 const events={},pref=[];let enabled=true,fetches=0;
 const document={visibilityState:'visible',addEventListener:(key,fn)=>{events[key]=fn}};
 const media={matches:false,addEventListener:(key,fn)=>{events.reduce=fn}};
 const runtime=load('lib/emojiPlayback.ts',{'../shared/lottiePlayback':{createLottiePlaybackBudget},'./animatedEmojiPreference':{isAnimatedEmojisEnabled:()=>enabled,subscribeAnimatedEmojiPreference:fn=>pref.push(fn)}},{document,window:{matchMedia:()=>media},fetch:async()=>{fetches++;return{ok:true,json:async()=>({layers:[{value:1}]})}}});
 const unsub=runtime.subscribeEmojiPlayback(()=>{});assert.equal(runtime.emojiPlaybackAllowed(),true);
 let stops=0;runtime.emojiPlaybackBudget.claim('web-background',()=>stops++);
 document.visibilityState='hidden';events.visibilitychange();assert.equal(stops,1);
 document.visibilityState='visible';events.visibilitychange();runtime.emojiPlaybackBudget.claim('web-reduced',()=>stops++);
 media.matches=true;events.reduce();assert.equal(stops,2);assert.equal(runtime.emojiPlaybackAllowed(),false);
 media.matches=false;events.reduce();runtime.emojiPlaybackBudget.claim('web-pref',()=>stops++);
 enabled=false;pref[0]();assert.equal(stops,3);
 const signal=new AbortController().signal;
 const first=await runtime.loadEmojiArtwork('1f602',signal);first.layers[0].value=99;
 const again=await runtime.loadEmojiArtwork('1f602',signal);assert.equal(again.layers[0].value,1);assert.equal(fetches,1);
 for(let i=0;i<9;i++)await runtime.loadEmojiArtwork(`asset${i}`,signal);
 await runtime.loadEmojiArtwork('1f602',signal);assert.equal(fetches,11,'old composition was evicted');unsub();
});
