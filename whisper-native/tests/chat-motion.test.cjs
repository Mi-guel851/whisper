const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('node:vm'),path=require('node:path'),ts=require('typescript');
const root=path.resolve(__dirname,'..');
function compile(file,bindings={}){const module={exports:{}};const code=ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;vm.runInNewContext('(function(require,module,exports){'+code+'})',{console,setTimeout,clearTimeout})(name=>name in bindings?bindings[name]:require(name),module,module.exports);return module.exports;}
const policy=compile('lib/chatMotion.ts');
test('protected media, quotes and consumed media never enter a snapshot',()=>{
 const message={content:'hello',is_view_once:false};assert.equal(policy.isDustText(message),true);
 for(const field of ['image_path','audio_path','image_viewed_at','audio_viewed_at','media_url','media_kind','reply_to_id'])assert.equal(policy.isDustText({...message,[field]:'present'}),false,field);
 assert.equal(policy.isDustText({...message,is_view_once:true}),false);assert.equal(policy.isDustText({content:''}),false);
});
test('capture dimensions include density and have a strict finite pixel budget',()=>{
 assert.equal(policy.canDustSnapshot(360,160,3,true),true);
 for(const args of [[360,360,4,true],[500,100,1,true],[300,361,1,true],[NaN,10,1,true],[360,100,0,true],[360,100,1,false]])assert.equal(policy.canDustSnapshot(...args),false);
});
test('one snapshot lease at a time; stale release cannot steal a new lease',()=>{
 const acquire=policy.createDustBudget(),first=acquire();assert.ok(first);assert.equal(acquire(),null);first();const second=acquire();assert.ok(second);first();assert.equal(acquire(),null);second();assert.ok(acquire());
});
test('arrival effects skip history, dedupe confirmations/recycling and cap bursts',()=>{
 const arrival=policy.createArrivalBudget(),now=Date.now(),date=new Date(now).toISOString();assert.equal(arrival('old',new Date(now-10000).toISOString(),now,now),false);
 assert.equal(arrival('one',date,now,now),true);assert.equal(arrival('one',date,now,now),false);assert.equal(arrival('two',date,now,now),true);assert.equal(arrival('three',date,now,now),true);assert.equal(arrival('four',date,now,now),false);
 assert.equal(arrival('next',new Date(now+1100).toISOString(),now,now+1100),true);assert.equal(arrival('bad','invalid',now,now),false);
});
test('live chrome uses Android RenderEffect API31+, never the old CPU backend',()=>{
 const chrome=compile('lib/liveChrome.ts');for(const v of [26,29,30,'30'])assert.equal(chrome.supportsLiveChrome('android',v),false);for(const v of [31,36,'36'])assert.equal(chrome.supportsLiveChrome('android',v),true);assert.equal(chrome.supportsLiveChrome('ios','26'),true);assert.equal(chrome.supportsLiveChrome('web','999'),false);
 assert.equal(chrome.CHROME_BLUR_METHOD,'dimezisBlurViewSdk31Plus');
});
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};}
async function flush(){for(let i=0;i<12;i++)await Promise.resolve();}
function dustHarness({active=true,plainText=true,reduced=false}={}){
 const effects=[],refs=[],states=[],timings=[],capture=deferred();let captures=0;const acquire=policy.createDustBudget();
 const jsx=(type,props)=>({type,props});
 const React={useRef:initial=>{const ref={current:initial};refs.push(ref);return ref},useState:()=>[null,value=>states.push(value)],useEffect:fn=>effects.push(fn)};
 const Animated={useSharedValue:value=>({value}),useReducedMotion:()=>reduced,useAnimatedStyle:fn=>({}),useDerivedValue:fn=>({value:fn()}),withTiming:(value,config)=>{timings.push(config);return value},cancelAnimation(){},Easing:{linear:0},default:{View:'AnimatedView'}};Animated.__esModule=true;
 const {DissolveRow}=compile('components/chat/DissolveRow.tsx',{'react':React,'react-native':{PixelRatio:{get:()=>2},StyleSheet:{absoluteFill:{}},View:'View'},'react-native-reanimated':Animated,'react/jsx-runtime':{jsx,jsxs:jsx},'./TextDustCanvas':{__esModule:true,TextDustCanvas:'Canvas',captureTextDust:async()=>{captures++;const image=await capture.promise;return {image,source:{}}}},'@/lib/chatMotion':{...policy,acquireDust:acquire}});
 const row=DissolveRow({dissolving:false,active,plainText,mine:true,children:'safe text'});row.props.onLayout({nativeEvent:{layout:{width:300,height:100}}});refs[0].current={};
 // Reuse the actual measured refs in a second render with the deletion flag.
 let index=0;React.useRef=()=>refs[index++];effects.length=0;DissolveRow({dissolving:true,active,plainText,mine:true,children:'safe text'});const cleanup=effects[0]();
 return{capture,states,cleanup,captures:()=>captures,timings};
}
test('late capture after unmount is disposed without publishing a frame',async()=>{
 const h=dustHarness();await flush();assert.equal(h.captures(),1);h.cleanup();let disposed=0;h.capture.resolve({width:()=>600,height:()=>200,dispose(){disposed++}});await flush();assert.equal(disposed,1);assert.equal(h.states.some(Boolean),false);
});
test('snapshot is released on cleanup, and inactive/private/reduced rows never capture',async()=>{
 const h=dustHarness();let disposed=0;h.capture.resolve({width:()=>600,height:()=>200,dispose(){disposed++}});await flush();assert.equal(h.states.filter(Boolean).length,1);h.cleanup();assert.equal(disposed,1);
 for(const config of [{active:false},{plainText:false},{reduced:true}]){const row=dustHarness(config);assert.equal(row.captures(),0);row.cleanup?.();}
});
test('artifact verification rejects missing, empty and wrong-ABI renderers',async()=>{
 const {missingMotionAbis}=await import('../scripts/motion-libs.mjs');const entries=[{name:'lib/arm64-v8a/librnskia.so',uncompressedSize:100}];
 assert.deepEqual(missingMotionAbis(entries,new Set(['arm64-v8a','armeabi-v7a'])),['armeabi-v7a']);assert.deepEqual(missingMotionAbis([{...entries[0],uncompressedSize:0}],['arm64-v8a']),['arm64-v8a']);assert.deepEqual(missingMotionAbis(entries,['arm64-v8a']),[]);
});
test('slow or unexpectedly oversized native snapshots are discarded, not rendered',async()=>{
 const slow=dustHarness();await flush();await new Promise(resolve=>setTimeout(resolve,120));let disposed=0;slow.capture.resolve({width:()=>600,height:()=>200,dispose(){disposed++}});await flush();assert.equal(disposed,1);assert.equal(slow.states.filter(Boolean).length,0);slow.cleanup();
 const big=dustHarness();await flush();big.capture.resolve({width:()=>4000,height:()=>4000,dispose(){disposed++}});await flush();assert.equal(disposed,2);assert.equal(big.states.filter(Boolean).length,0);big.cleanup();
});
