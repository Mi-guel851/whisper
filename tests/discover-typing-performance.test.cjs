const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const root=path.resolve(__dirname,'..');
function compile(source,bindings={}){const module={exports:{}};const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;const context={console,...bindings};vm.runInNewContext('(function(require,module,exports){'+js+'})',context)(id=>bindings.require?bindings.require(id):require(id),module,module.exports);return{exports:module.exports,context};}
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const presentation=compile(read('whisper-native/lib/discoverPresentation.ts')).exports;
const layout=compile(read('whisper-native/lib/layout.ts'),{require:()=>presentation}).exports;
test('compact phone cards fit the reference rhythm and larger fonts gain room',()=>{
 const phone=layout.discoverLayout(414),large=layout.discoverLayout(414,1.8),tablet=layout.discoverLayout(900);
 assert.ok(phone.tileWidth<200);assert.ok(phone.tileWidth*2+14*phone.density<414);assert.ok(phone.personWidth<110);assert.ok(large.personWidth>phone.personWidth);assert.ok(large.tileHeight>phone.tileHeight);assert.equal(tablet.density,1);assert.equal(tablet.tileWidth,280);
 const styled=presentation.compactDiscoverStyles({card:{padding:16,fontSize:42,flex:1,opacity:.8,borderWidth:1,width:'100%'}},2/3).card;
 assert.equal(styled.fontSize,28);assert.equal(styled.flex,1);assert.equal(styled.opacity,.8);assert.equal(styled.borderWidth,1);assert.equal(styled.width,'100%');
});
test('native featured gradients keep the web CSS angle at different card ratios',()=>{
 for(const [w,h] of [[181,132],[272,198],[300,300]]){const {start,end}=presentation.discoverGradient(w,h);const dx=(end.x-start.x)*w,dy=(end.y-start.y)*h;const angle=Math.atan2(dx,-dy)*180/Math.PI;assert.ok(Math.abs(angle-145)<1e-9);assert.ok(Math.abs(start.x+end.x-1)<1e-9);assert.ok(Math.abs(start.y+end.y-1)<1e-9);}
});
function composerHarness(native){
 let height=44,changed=0,reads=0,observer;const frames=new Map(),events=new Map(),winEvents=new Map();let index=0;const style={height:'',values:{},getPropertyValue(k){return this.values[k]||''},setProperty(k,v){this.values[k]=v},removeProperty(k){delete this.values[k]}};
 const field={style,isConnected:true,scrollHeight:44,getBoundingClientRect(){reads++;return{height}},addEventListener:(n,cb)=>events.set(n,cb),removeEventListener:n=>events.delete(n)};
 const {attachComposerLayout}=compile(read('lib/chatComposerLayout.ts'),{CSS:{supports:()=>native},requestAnimationFrame:cb=>{frames.set(++index,cb);return index},cancelAnimationFrame:id=>frames.delete(id),ResizeObserver:class{constructor(cb){observer=cb}observe(){}disconnect(){observer=null}},window:{addEventListener:(n,cb)=>winEvents.set(n,cb),removeEventListener:n=>winEvents.delete(n)}}).exports;
 const dispose=attachComposerLayout(field,()=>changed++);return{field,dispose,frames,events,changed:()=>changed,reads:()=>reads,setHeight:v=>height=v,resize:()=>observer?.([]),flush(){const tasks=[...frames.values()];frames.clear();tasks.forEach(cb=>cb());}};
}
test('CSS-sized composers do no per-key measurement or scrolling',()=>{
 const h=composerHarness(true);assert.equal(h.events.has('input'),false);assert.equal(h.reads(),1);assert.equal(h.changed(),0);h.setHeight(68);h.resize();h.flush();assert.equal(h.changed(),1);h.resize();h.flush();assert.equal(h.changed(),1);h.dispose();assert.equal(h.frames.size,0);
});
test('fallback sizing coalesces bursts and does not pin for unchanged height',()=>{
 const h=composerHarness(false);for(let i=0;i<50;i++)h.events.get('input')();assert.equal(h.frames.size,1);h.flush();assert.equal(h.reads(),2);assert.equal(h.changed(),0);h.field.scrollHeight=68;h.setHeight(68);h.events.get('input')();h.flush();assert.equal(h.changed(),1);h.events.get('input')();h.dispose();assert.equal(h.frames.size,0);assert.equal(h.field.style.height,'');
});
test('production transcript memo skips draft-only renders and refreshes for real data',async()=>{
 const nativeRequire=require('node:module').createRequire(path.join(root,'whisper-native/package.json'));const React=nativeRequire('react'),renderer=nativeRequire('react-test-renderer');global.IS_REACT_ACT_ENVIRONMENT=true;
 const source=read('app/chat/[conversationId]/page.tsx'),ast=ts.createSourceFile('chat.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let initializer;
 function visit(node){if(ts.isVariableDeclaration(node)&&node.name.getText(ast)==='timelineNodes')initializer=node.initializer.getText(ast);ts.forEachChild(node,visit)}visit(ast);assert.ok(initializer);
 let traversals=0;function rows(count){const values=Array.from({length:count},(_,i)=>({id:String(i),sender_id:'me',created_at:'2026-11-16T10:00:00Z'}));values.map=function(fn){traversals++;return Array.prototype.map.call(this,fn)};return values;}
 const noop=()=>{};const bindings={dmCapabilities:true,beginEdit:noop,useMemo:React.useMemo,visibleTimeline:rows(300),myId:'me',isFriendConversation:true,callGate:null,showToast:noop,blockState:{either:false},startVoiceCall:noop,messagesById:new Map(),reactionsByMessage:new Map(),NO_REACTIONS:{},actionMenuFor:null,toggleReaction:noop,startPress:noop,cancelPress:noop,handleViewPhoto:noop,handlePlayAudio:noop,viewingPhotoId:null,copyMessage:noop,togglePin:noop,pinnedMessageIds:new Set(),searchHitSet:new Set(),searchHits:[],activeHit:0,highlightedId:null,jumpToMessage:noop,registerMessageRef:noop,retryMessage:noop,setActionMenuFor:noop,setReplyingTo:noop,setDeleteConfirm:noop,sameDay:()=>true,dayLabel:()=>'',MessageBubble:()=>React.createElement('span',null,'message'),CallEntryRow:()=>null,require:name=>name==='react/jsx-runtime'?nativeRequire(name):require(name)};
 const result=compile('module.exports=function Fixture(){return '+initializer+';};',bindings);const Fixture=result.exports;let view;await renderer.act(async()=>{view=renderer.create(React.createElement(Fixture,{draft:''}))});
 for(let i=0;i<30;i++)await renderer.act(async()=>view.update(React.createElement(Fixture,{draft:'x'.repeat(i+1)})));
 assert.equal(traversals,1,'typing must not remap the 300-message transcript');result.context.visibleTimeline=rows(301);await renderer.act(async()=>view.update(React.createElement(Fixture,{draft:'next'})));assert.equal(traversals,2);await renderer.act(async()=>view.unmount());
});
