const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
function load(file,imports={},globals={}){
 const module={exports:{}};
 const code=ts.transpileModule(read(file),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(`(function(require,module,exports){${code}\n})`,{console,setTimeout,clearTimeout,...globals})(id=>{if(id in imports)return imports[id];throw Error(id);},module,module.exports);
 return module.exports;
}
const policy=load('shared/chatEmoji.ts');
test('one grapheme includes joined families, modifiers, flags, keycaps and tag flags',()=>{
 for(const emoji of ['😂','❤️','👨‍👩‍👧‍👦','👍🏾','🇳🇬','1️⃣','#️⃣','🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}','🧑🏽‍🚀']) assert.equal(policy.chatEmojiCount(emoji),1,emoji);
 assert.equal(policy.chatEmojiCount('  😂 \n '),1);
 assert.equal(policy.chatEmojiCount('😂 🥹'),2); assert.equal(policy.chatEmojiCount('😂😂😂'),3);
});
test('text, malformed sequences, four emoji and media never become a bare emoji message',()=>{
 for(const text of ['',null,'hello 😂','😂!','1','\uFE0F','©\uFE0E','🇳','🏾','😂😂😂😂','😂'.repeat(1000)]) assert.equal(policy.chatEmojiCount(text),0,String(text).slice(0,20));
 for(const field of ['is_view_once','image_path','image_viewed_at','audio_path','audio_viewed_at','media_url','media_kind']) assert.equal(policy.messageEmojiCount({content:'😂',[field]:true}),0,field);
 assert.equal(policy.messageEmojiCount({content:'😂',reply_to_id:'quote'}),1);
});
test('animation budget drops excess work, cooldown prevents replays, cleanup is idempotent',()=>{
 const claim=policy.createEmojiMotionBudget(3,12000,4),a=claim('a',0),b=claim('b',0),c=claim('c',0);
 assert.ok(a&&b&&c);assert.equal(claim('d',0),null);a();a();assert.equal(claim('a',1000),null);
 const d=claim('d',1000);assert.ok(d);assert.equal(claim('e',1000),null);b();c();d();assert.ok(claim('a',12000));
 const bounded=policy.createEmojiMotionBudget(1,12000,4);for(let i=0;i<10000;i++)bounded('key'+i,0)();assert.ok(bounded('key0',1),'history is bounded');
});
test('viewability notifies changed message IDs only and unsubscribes recycled rows',()=>{
 const store=policy.createMessageVisibility();let a=0,b=0;
 const off=store.subscribe('a',()=>a++);store.subscribe('b',()=>b++);
 store.update(['a']);store.update(['a']);assert.equal(a,1);assert.equal(b,0);
 store.update(['a','b']);assert.equal(a,1);assert.equal(b,1);off();store.update([]);assert.equal(a,1);assert.equal(b,2);assert.equal(store.has('a'),false);
});
function webMotionHarness(){
 const effects=[],cleanups=[],listeners=new Map(),reduced={matches:false,addEventListener(_,fn){this.change=fn;},removeEventListener(){this.change=null;}};
 const document={visibilityState:'visible',addEventListener(name,fn){listeners.set(fn,name);},removeEventListener(_,fn){listeners.delete(fn);}};
 let observers=0,disconnected=0,animationCount=0,cancelled=0,current;
 class Observer {constructor(callback){this.callback=callback;this.elements=new Set();current=this;observers++;}observe(e){this.elements.add(e);}unobserve(e){this.elements.delete(e);}disconnect(){disconnected++;}enter(e){this.callback([{target:e,isIntersecting:true,intersectionRatio:1}]);}}
 const component=load('components/chat/EmojiPulse.tsx',{'react':{useEffect:fn=>effects.push(fn),useRef:()=>({current:element})},'react/jsx-runtime':{jsx:(_,props)=>props},'@/shared/chatEmoji':policy},{IntersectionObserver:Observer,document,matchMedia:()=>reduced});
 let element;
 function mount(id,signature){element={animate(frames,options){assert.equal(options.iterations,1);assert.equal(options.duration,680);assert.ok(frames.every(frame=>Object.keys(frame).every(key=>key==='transform'||key==='offset')));animationCount++;return{finished:new Promise(()=>{}),cancel(){cancelled++;}};}};const e=element;component.default({id,signature,children:'😂'});cleanups.push(effects.pop()());return e;}
 return{mount,enter:e=>current.enter(e),hide(){document.visibilityState='hidden';for(const fn of listeners.keys())fn();},reduce(){reduced.matches=true;reduced.change?.();},cleanup(){for(const fn of cleanups)fn();},stats:()=>({observers,disconnected,animationCount,cancelled,listeners:listeners.size})};
}
test('web shares one observer, runs at most three finite compositor animations and releases on hide',()=>{
 const h=webMotionHarness(),elements=Array.from({length:4},(_,i)=>h.mount('emoji'+i));elements.forEach(h.enter);assert.equal(h.stats().observers,1);assert.equal(h.stats().animationCount,3);
 h.hide();assert.equal(h.stats().cancelled,3);h.cleanup();assert.equal(h.stats().listeners,0);assert.equal(h.stats().disconnected,1);
});
test('web cancels running motion when reduced motion is enabled',()=>{
 const h=webMotionHarness(),e=h.mount('reduced');h.enter(e);h.reduce();assert.equal(h.stats().cancelled,1);h.cleanup();
});
test('native receive-content integration is generated, registered idempotently and bounded',()=>{
 const {createRequire}=require('node:module'),nativeRequire=createRequire(path.join(root,'whisper-native/package.json'));
 const plugin=nativeRequire('./plugins/withWhisperComposerPaste.js'),sources=plugin.kotlinSources('app.whisper');
 const base='package app.whisper\nclass Main { val packages = PackageList(this).packages.apply { } }';
 const registered=plugin.registerPackage(base,'app.whisper');assert.match(registered,/import app.whisper.composer.WhisperComposerPackage/);assert.match(registered,/add\(WhisperComposerPackage\(\)\)/);assert.equal(plugin.registerPackage(registered,'app.whisper'),registered);assert.throws(()=>plugin.registerPackage('changed','app.whisper'),/anchor changed/);
 assert.match(sources.pkg,/listOf\(WhisperComposerPaste\(context\)\)/);
 assert.match(sources.module,/setOnReceiveContentListener\(input, arrayOf\("image\/\*"\)\)/);
 assert.match(sources.module,/description.hasMimeType\("image\/gif"\)\) payload/);
 assert.match(sources.module,/16 \* 1024 \* 1024/);assert.match(sources.module,/newSingleThreadExecutor/);assert.match(sources.module,/releasePermission/);assert.match(sources.module,/parts.second/);assert.match(sources.module,/whisper-dm-composer/);
 assert.doesNotMatch(sources.module,/getPrimaryClip|primaryClip|Base64|scheduleAtFixedRate/);
 assert.match(sources.module,/removeOnGlobalFocusChangeListener/);assert.match(sources.module,/worker.shutdown/);
 const config=JSON.parse(read('whisper-native/app.json')).expo;assert.ok(config.plugins.includes('./plugins/withWhisperComposerPaste'));assert.equal(config.version,'1.3.6');assert.equal(config.runtimeVersion.policy,'appVersion');
});
test('iOS hooks only opted-in native Paste and decodes bounded thumbnails away from main',()=>{
 const {createRequire}=require('node:module'),nativeRequire=createRequire(path.join(root,'whisper-native/package.json'));
 const {source}=nativeRequire('./plugins/withWhisperTypingCaret.js');
 assert.match(source,/RCTUITextView/);assert.match(source,/WhisperOriginalPaste/);assert.match(source,/WhisperIsComposer/);assert.match(source,/contextMenuHidden/);assert.match(source,/hasImages/);assert.match(source,/CGImageSourceCreateThumbnailAtIndex/);assert.match(source,/kCGImageSourceThumbnailMaxPixelSize:@2048/);assert.match(source,/dispatch_get_global_queue/);assert.match(source,/16 \* 1024 \* 1024/);assert.match(source,/sourceInput.isFirstResponder/);assert.match(source,/removeObserver:self/);
 assert.doesNotMatch(source,/base64Encoded|pasteboard.image\b/);
});
test('composer removes the paste icon and uses the native event; web retains native image onPaste',()=>{
 const native=read('whisper-native/app/conversation.tsx'),web=read('app/chat/[conversationId]/page.tsx');
 assert.doesNotMatch(native,/clipboard-outline|Paste image or screenshot|getClipboardImage|Clipboard.getImageAsync/);
 assert.match(native,/nativeID="whisper-dm-composer"/);assert.match(native,/WhisperComposerImagePaste/);assert.match(native,/subscription.remove\(\); NativeModules.WhisperComposerPaste\?\.stop/);assert.match(native,/bridge.prepare\(copied.uri, 2048\)/);
 assert.match(web,/onPaste=\{pasteChatImage\}/);assert.match(web,/clipboardData.items/);assert.match(web,/image.type === "image\/gif"/);assert.match(web,/bareEmoji \? "chat-single-emoji"/);
 assert.match(native,/bareEmoji \|\| \(isSticker/);assert.match(native,/onViewableItemsChanged=\{onEmojiViewable\}/);
});
function nativeMotionHarness({active=true,visible=true,reduced=false}={}){
 const effects=[],timers=new Map(),values=[],sequences=[];let cancelled=0,nextTimer=0;
 const hooks={createContext:value=>({value}),useContext:()=>({visibility:{subscribe:()=>()=>{},has:()=>visible},active}),useEffect:fn=>effects.push(fn),useCallback:fn=>fn,useSyncExternalStore:(_,get)=>get()};
 const animated={default:{View:'Animated.View'},cancelAnimation(){cancelled++;},useAnimatedStyle:fn=>fn(),useReducedMotion:()=>reduced,useSharedValue:v=>{const value={value:v};values.push(value);return value;},withSequence(...steps){sequences.push(steps);return steps;},withTiming:(value,options)=>({value,...options})};
 const component=load('whisper-native/components/chat/EmojiPulse.tsx',{'react':hooks,'react-native-reanimated':animated,'react/jsx-runtime':{jsx:(_,props)=>props},'../../../shared/chatEmoji':policy},{setTimeout:fn=>{timers.set(++nextTimer,fn);return nextTimer;},clearTimeout:id=>timers.delete(id)});
 const cleanups=[];
 return{mount(props={}){component.EmojiPulse({id:'native-'+effects.length,...props,children:'😂'});cleanups.push(effects.at(-1)());},stats:()=>({timers:timers.size,cancelled,sequences,values}),cleanup(){for(const fn of cleanups)fn?.();}};
}
test('native pulse is finite UI-thread timing and releases timers/shared values on unmount',()=>{
 const h=nativeMotionHarness();for(let i=0;i<4;i++)h.mount({id:'n'+i});assert.equal(h.stats().sequences.length,3);assert.equal(h.stats().timers,3);
 for(const sequence of h.stats().sequences)assert.equal(sequence.reduce((sum,step)=>sum+step.duration,0),680);
 h.cleanup();assert.equal(h.stats().timers,0);assert.equal(h.stats().cancelled,3);assert.ok(h.stats().values.slice(0,3).every(value=>value.value===0));
});
test('native offscreen, background, reduced-motion and menu-preview rows stay static',()=>{
 for(const config of [{active:false},{visible:false},{reduced:true}]){const h=nativeMotionHarness(config);h.mount();assert.equal(h.stats().sequences.length,0);assert.equal(h.stats().timers,0);h.cleanup();}
 const h=nativeMotionHarness();h.mount({disabled:true});assert.equal(h.stats().sequences.length,0);h.cleanup();
});

function nativeReactionRow({mine=true,sticker=false,bareEmoji=false}={}) {
 const file='whisper-native/app/conversation.tsx',source=read(file),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let initializer;
 function find(node){if(ts.isVariableDeclaration(node)&&node.name.getText(ast)==='bubbleRow')initializer=node.initializer.getText(ast);ts.forEachChild(node,find);}find(ast);assert.ok(initializer);
 const styles=new Proxy({},{get:(_,name)=>name}),element=(type,props)=>({type,props});
 const globals={styles,Animated:{View:'Animated.View'},View:'View',Text:'Text',LinearGradient:'Gradient',EmojiPulse:'EmojiPulse',AnimatedEmojiMessage:'AnimatedEmojiMessage',mine,isSticker:sticker,bareEmoji,message:{id:'m',content:sticker?'':'😂'},body:{type:'Art'},metaInside:{type:'Receipts'},metaPlacement:sticker||bareEmoji?'chip':'inside',reactionSummary:{total:1,visible:[{emoji:'😂',count:1,mine:true}],hiddenCount:0},reactionChips:[{emoji:'😂',count:1,mine:true}],presentational:false,bubblePaint:{colors:['cyan','purple']},bubbleContents:{type:'Contents',props:{children:[{type:'Art'},{type:'Receipts'}]}},bubbleColors:['cyan','purple'],GRADIENT_COLORS:['cyan','purple'],bubbleRadii:()=>({}),position:'single',animatedRowStyle:{}};
 return loadInline(`module.exports=${initializer};`,{'react/jsx-runtime':{jsx:element,jsxs:element}},globals);
}
function loadInline(source,imports,globals){const module={exports:{}};const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;vm.runInNewContext(`(function(require,module,exports){${code}})`,globals)(id=>imports[id],module,module.exports);return module.exports;}
test('native sticker and single-emoji reactions precede their separate receipt lane on both sides',()=>{
 for(const mine of [true,false])for(const kind of [{sticker:true},{bareEmoji:true}]){
  const row=nativeReactionRow({mine,...kind}),wrap=row.props.children,children=wrap.props.children;
  assert.equal(children[0].props.children.type,'Art');assert.match(children[1].props.accessibilityLabel,/1 reaction/);assert.equal(children[2].type,'Receipts');
  assert.ok(children[1].props.style.includes(mine?'reactionRowMine':'reactionRowTheirs'));
  assert.equal(children[1].props.children.type,'View','reaction layout is a plain row with bounded artwork chips');
 }
});
test('native ordinary bubbles retain in-bubble receipts and the reaction stays after the visual bubble',()=>{
 const wrap=nativeReactionRow().props.children;
 assert.equal(wrap.props.children[0].type,'Gradient');assert.equal(wrap.props.children[0].props.children.props.children[1].type,'Receipts');assert.match(wrap.props.children[1].props.accessibilityLabel,/reaction/);
});
test('reaction rims follow the theme and use measured flow rather than an absolute timestamp anchor',()=>{
 const file='whisper-native/app/conversation.tsx',source=read(file),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let style;
 function find(node){if(ts.isPropertyAssignment(node)&&node.name.getText(ast)==='reactionRow')style=node.initializer.getText(ast);ts.forEachChild(node,find);}find(ast);assert.ok(style);
 for(const CHAT of [{canvas:'#EDE7F6',bubbleIn:'#FFFFFF'},{canvas:'#06060E',bubbleIn:'#16161F'},{canvas:'#000000',bubbleIn:'#16181C'}]){
  const value=loadInline(`module.exports=${style};`,{}, {CHAT});assert.equal(value.position,undefined);assert.equal(value.bottom,undefined);assert.equal(value.height,undefined);assert.equal(value.borderColor,CHAT.canvas);assert.equal(value.backgroundColor,CHAT.bubbleIn);assert.equal(value.borderWidth,2);
 }
 const web=read('app/chat/[conversationId]/page.tsx'),reaction=web.indexOf('aria-label="Message reactions"'),receipt=web.indexOf('{(isStickerMessage || bareEmoji) && (');assert.ok(receipt>reaction);assert.ok(web.indexOf('chat-day-chip',receipt)>receipt);assert.match(web.slice(reaction-180,reaction),/var\(--chat-canvas\)/);assert.match(web.slice(reaction-180,reaction),/var\(--chat-bubble-in\)/);
});
