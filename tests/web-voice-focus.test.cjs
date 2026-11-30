const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function focus() {
 const module={exports:{}};
 const js=ts.transpileModule(fs.readFileSync('lib/voicePlaybackFocus.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
 vm.runInNewContext(`(function(exports){${js}})`,{})(module.exports);
 return module.exports;
}
test('new selection stops the previous voice and invalidates its pending load',()=>{
 const f=focus();let paused=0;const first=()=>paused++,second=()=>{};
 const old=f.takeVoicePlayback(first);const next=f.takeVoicePlayback(second);
 assert.equal(paused,1);assert.equal(f.ownsVoicePlayback(first,old),false);assert.equal(f.ownsVoicePlayback(second,next),true);
 f.releaseVoicePlayback(first);assert.equal(f.ownsVoicePlayback(second,next),true);
 f.releaseVoicePlayback(second);assert.equal(f.ownsVoicePlayback(second,next),false);
});
test('repeated same-player intent invalidates older async work without pausing itself',()=>{
 const f=focus();let pauses=0;const stop=()=>pauses++;
 const old=f.takeVoicePlayback(stop),current=f.takeVoicePlayback(stop);
 assert.equal(pauses,0);assert.equal(f.ownsVoicePlayback(stop,old),false);assert.equal(f.ownsVoicePlayback(stop,current),true);
});
test('actual web players stop each other and a late signing response cannot autoplay', async()=>{
 const path=require('node:path');
 const React=require('../whisper-native/node_modules/react');
 const Renderer=require('../whisper-native/node_modules/react-test-renderer');
 const jsx=require('../whisper-native/node_modules/react/jsx-runtime');
 const load=require('../whisper-native/tests/helpers/load-tsx.cjs');
 const f=focus();let finish;const players=[];
 const Original=global.Audio;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 global.Audio=class{constructor(uri){this.uri=uri;this.paused=true;this.currentTime=0;players.push(this)}pause(){this.paused=true;this.onpause?.()}async play(){this.paused=false;this.onplay?.()}};
 const component=load(path.resolve('components/chat/VoicePlayer.tsx'),{react:React,'react/jsx-runtime':jsx,'lucide-react':{Play:'Play',Pause:'Pause',Loader2:'Loading',Mic:'Mic'},'./ViewOnceContent':{ViewOnceContent:'Once'},'@/lib/voicePlaybackFocus':f,'@/lib/supabase/client':{supabase:{storage:{from:()=>({createSignedUrl:async id=>id==='slow'?new Promise(r=>finish=r):{data:{signedUrl:id},error:null}})}}}}).default;
 let view;const quiet=console.error;console.error=()=>{};
 const buttons=()=>view.root.findAllByType('button').filter(n=>/Play voice note|Pause voice note/.test(n.props['aria-label']));
 try{
  await Renderer.act(async()=>{view=Renderer.create(React.createElement(React.Fragment,null,...['slow','fast'].map(id=>React.createElement(component,{key:id,messageId:id,audioPath:id,durationMs:1000,waveform:[],isMe:false,isViewOnce:false,viewedAt:null,onRequestViewOnce:async()=>null}))))});
  let pending;await Renderer.act(async()=>{pending=buttons()[0].props.onClick()});
  await Renderer.act(async()=>{await buttons()[1].props.onClick()});
  assert.equal(players.filter(p=>!p.paused).length,1);
  await Renderer.act(async()=>{finish({data:{signedUrl:'slow'},error:null});await pending});
  assert.equal(players.find(p=>p.uri==='slow').paused,true);assert.equal(players.find(p=>p.uri==='fast').paused,false);
  await Renderer.act(async()=>{await buttons()[0].props.onClick()});
  assert.equal(players.find(p=>p.uri==='fast').paused,true);assert.equal(players.filter(p=>!p.paused).length,1);
 }finally{await Renderer.act(async()=>view?.unmount());global.Audio=Original;console.error=quiet}
});
test('recovery merge retains older history and pending sends while deduplicating receipts',()=>{
 const module={exports:{}};const js=ts.transpileModule(fs.readFileSync('lib/chatCatchup.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(`(function(exports){${js}})`,{Map})(module.exports);
 const result=module.exports.mergeChatCatchup([{id:'old',created_at:'1'},{id:'same',created_at:'2',read_at:null},{id:'pending',created_at:'4'}],[{id:'same',created_at:'2',read_at:'now'},{id:'new',created_at:'3'}]);
 assert.deepEqual(Array.from(result,r=>r.id),['old','same','new','pending']);assert.equal(result[1].read_at,'now');
});
test('actual chat recovery pages missed messages without overlapping requests or applying errors',async()=>{
 const source=fs.readFileSync('app/chat/[conversationId]/page.tsx','utf8'),ast=ts.createSourceFile('chat.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let body;
 function visit(n){if(ts.isFunctionDeclaration(n)&&n.name?.text==='recoverMessages')body=n.getText(ast);ts.forEachChild(n,visit)}visit(ast);assert.ok(body);
 let rows=[{id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',created_at:'2026-11-30T10:00:00Z'}],resolve,calls=0,cursor=null;
 const chain={select(){return this},eq(){return this},gte(){return this},or(value){cursor=value;return this},order(){return this},range(){calls++;return new Promise(r=>resolve=r)}};
 const context={cancelled:false,recovering:false,document:{visibilityState:'visible'},messagesRef:{current:rows},supabase:{from:()=>chain},conversationId:'chat',MESSAGES_PAGE_SIZE:2,setMessages:fn=>rows=fn(rows),mergeChatCatchup:(old,incoming)=>{const m=new Map(old.map(r=>[r.id,r]));incoming.forEach(r=>m.set(r.id,r));return [...m.values()]}};
 const code=ts.transpileModule(body,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 const run=vm.runInNewContext(code+';recoverMessages',context);
 const first=run();await run();assert.equal(calls,1);
 resolve({data:[{id:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',created_at:'2026-11-30T11:00:00Z'},{id:'cccccccc-cccc-cccc-cccc-cccccccccccc',created_at:'2026-11-30T11:00:00Z'}],error:null});
 await new Promise(done=>setImmediate(done));assert.equal(calls,2);assert.match(cursor,/id.gt.cccccccc-cccc-cccc-cccc-cccccccccccc/);
 resolve({data:[{id:'dddddddd-dddd-dddd-dddd-dddddddddddd',created_at:'2026-11-30T12:00:00Z'}],error:null});await first;assert.equal(rows.length,4);
 const failed=run();resolve({data:null,error:new Error('offline')});await failed;assert.equal(rows.length,4);assert.equal(context.recovering,false);
 context.cancelled=true;await run();assert.equal(calls,3);
});
