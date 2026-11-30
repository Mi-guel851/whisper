const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');
function load(file, stubs={}) {
  const source=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const module={exports:{}};
  vm.runInNewContext(`(function(require,module,exports){${code}\n})`,{Date,Blob,Response,process:{env:{}},setTimeout,clearTimeout,setInterval,clearInterval,console})(name=>{
    if(name in stubs)return stubs[name];
    throw new Error(`Unexpected import ${name}`);
  },module,module.exports);
  return module.exports;
}
test('edit availability permits owned plain text only within fifteen minutes',()=>{
  const {canEditDM}=load('shared/dmPolicy.ts'); const now=Date.now();
  const message={sender_id:'a',content:'hello',created_at:new Date(now-1000).toISOString()};
  assert.equal(canEditDM(message,'a',now),true);
  for(const change of [{sender_id:'b'},{created_at:new Date(now-900000).toISOString()},{created_at:'invalid'},{created_at:new Date(now+1000).toISOString()},{is_view_once:true},{audio_path:'x'},{audio_viewed_at:'x'},{image_viewed_at:'x'},{media_kind:'sticker'},{content:''}]) assert.equal(canEditDM({...message,...change},'a',now),false,JSON.stringify(change));
});
function session(route) {
  const source=fs.readFileSync(path.join(__dirname,'../whisper-native/lib/calls/callSession.ts'),'utf8');
  const start=source.indexOf('  toggleSpeaker = async () => {');
  const end=source.indexOf('  /** Collapse',start);
  const calls=[];
  const Class=vm.runInNewContext(`(class {${source.slice(start,end)}})`,{
    setForcedSpeaker:value=>calls.push(["force",value]),
    routeOSCallSpeaker:async value=>calls.push(["telecom",value]),
    InCallManager:{setForceSpeakerphoneOn:value=>calls.push(['force',value]),setSpeakerphoneOn:value=>calls.push(['legacy',value])},
    setCallSpeaker:async value=>{calls.push(['native',value]);return route(value);},
  });
  const instance=new Class();instance.state={callId:'one',status:'in_call',speakerOn:false};instance.notice=message=>{instance.lastNotice=message;};instance.publish=()=>calls.push(['publish',instance.state.speakerOn]);
  return {instance,calls};
}
test('speaker updates manager force state before final native routing and UI confirmation',async()=>{
  const {instance,calls}=session(()=>true);await instance.toggleSpeaker();
  assert.deepEqual(calls,[['force',true],['legacy',true],['telecom',true],['native',true],['publish',true]]);
  assert.equal(instance.state.speakerOn,true);
});
test('a rejected route restores the old route and never claims loudspeaker is active',async()=>{
  const {instance,calls}=session(()=>false);await instance.toggleSpeaker();
  assert.match(instance.lastNotice,/Couldn't change the call audio/);assert.equal(instance.state.speakerOn,false);assert.equal(calls.some(c=>c[0]==='publish'),false);
  assert.deepEqual(calls.slice(-4),[['force',false],['legacy',false],['telecom',false],['native',false]]);
});
test('route completion after hangup cannot update or restore an ended audio session',async()=>{
  let reject;const pending=new Promise((_,no)=>{reject=no;});
  const {instance,calls}=session(()=>pending);const work=instance.toggleSpeaker();
  await new Promise(resolve=>setImmediate(resolve));
  instance.state.status='ended';reject(new Error('ended'));await work;
  assert.equal(calls.length,4);assert.equal(instance.state.speakerOn,false);
});
test('transport failures preserve last confirmed badge, successful empty response revokes it',async()=>{
  let answer=[{user_id:'a',badge_type:'white',expires_at:new Date(Date.now()+3600000).toISOString()}];
  const supabase={rpc:async()=>answer instanceof Error?{error:answer,data:null}:{error:null,data:answer}};
  const verification=load('whisper-native/lib/verification.ts',{'@/lib/supabase':{supabase},'../../shared/membership':{newRequestKey:()=>''},'../../shared/member-verification':{publicBadge:value=>['blue','white'].includes(value)?value:null}});
  const core=load('whisper-native/lib/verifiedCore.ts');
  const store=load('whisper-native/lib/verified.ts',{'react':{},'./supabase':{supabase},'./verification':verification,'./verifiedCore':core,'./localFirst/account':{localAccount:()=>null},'./net':{isOnline:()=>true},'./verifiedSnapshot':{loadVerifiedSnapshot:async()=>new Map(),saveVerifiedSnapshot:async()=>{}},'./stableCollections':load('whisper-native/lib/stableCollections.ts')});
  await store.ensureVerified(['a']); assert.equal(store.verifiedBadgeType('a'),'white');
  // Clear only the boolean TTL using the core clock; the badge record is still live.
  const actualNow=Date.now;Date.now=()=>actualNow()+core.VERIFIED_TTL_MS+1;
  try {
    answer=new Error('offline');await store.ensureVerified(['a']);assert.equal(store.verifiedBadgeType('a'),'white');
    answer=[];await store.ensureVerified(['a']);assert.equal(store.verifiedBadgeType('a'),null);
  }finally{Date.now=actualNow;}
});
function audioEndpoint({once,actor='b'}) {
  const current={id:'m',conversation_id:'c',sender_id:'a',audio_path:'c/voice.m4a',audio_mime:'audio/mp4',is_view_once:once,audio_viewed_at:null};
  let writes=0,downloads=0,removes=0;
  const admin={
    from(table){
      let update;
      const q={select(){return q;},eq(){return q;},is(){return q;},update(value){update=value;return q;},
        async single(){return{data:table==='conversations'?{user_a:'a',user_b:'b'}:{...current},error:null};},
        async maybeSingle(){if(!current.audio_path)return{data:null,error:null};writes++;Object.assign(current,update);return{data:{id:'m'},error:null};}};
      return q;
    },
    storage:{from(){return{async download(){downloads++;return{data:new Blob(['audio'],{type:'audio/mp4'}),error:null};},async remove(){removes++;return{error:null};}};}}
  };
  let clients=0;
  const route=load('app/api/audio/view/route.ts',{
    'next/server':{NextResponse:Response},
    '@supabase/supabase-js':{createClient(){return {...admin,auth:{getUser:async()=>({data:{user:{id:actor}},error:null})}};}},
    '@/lib/apiGuard':{consume:async()=>null,rateLimitedResponse:()=>{throw Error('unexpected limiter');}},
  });
  return{post:()=>route.POST({json:async()=>({messageId:'m'}),headers:new Headers({authorization:'Bearer test'})}),stats:()=>({writes,downloads,removes})};
}
test('normal audio is replayable by both participants without consuming or deleting it',async()=>{
 for(const actor of ['a','b']){const h=audioEndpoint({once:false,actor});
  for(let i=0;i<2;i++){const res=await h.post();assert.equal(res.status,200);assert.equal(await res.text(),'audio');assert.equal(res.headers.get('cache-control'),'no-store');}
  assert.deepEqual(h.stats(),{writes:0,downloads:2,removes:0});
 }
});
test('concurrent view-once claims return bytes to one winner only',async()=>{
 const h=audioEndpoint({once:true});const responses=await Promise.all([h.post(),h.post()]);
 assert.deepEqual(responses.map(r=>r.status).sort(),[200,410]);assert.equal(h.stats().writes,1);assert.equal(h.stats().removes,1);
});
test('audio endpoint rejects outsiders and refuses sender replay of a view-once note',async()=>{
 for(const options of [{once:false,actor:'stranger'},{once:true,actor:'a'}]){
  const h=audioEndpoint(options);assert.equal((await h.post()).status,403);assert.deepEqual(h.stats(),{writes:0,downloads:0,removes:0});
 }
});
