import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStripped } from '../whisper-native/tests/helpers/load-stripped.mjs';
const config=loadStripped(new URL('../lib/ai/server/config.ts',import.meta.url),{},['LIMITS','MESSAGES','GROQ_ENDPOINT','DEFAULT_GROQ_MODEL']);
const extras=loadStripped(new URL('../shared/aiContext.ts',import.meta.url),{},['readAiExtras','helpActions']);
const busy='Whisper AI is a little busy right now — try again in a moment ✨';
const unavailable='Whisper AI is unavailable right now — try again shortly';
function provider({env={GROQ_API_KEY:'private-key'},status=200,payload={choices:[{message:{content:'Use your Whisper link.'},finish_reason:'stop'}]},reject=false,abort=false,headers={}}={}) {
  const calls=[],logs=[];
  const api=loadStripped(new URL('../lib/ai/server/groq.ts',import.meta.url),{'./config':abort?{...config,LIMITS:{...config.LIMITS,PROVIDER_TIMEOUT_MS:1}}:config},['readGroqConfig','askGroq'],{process:{env},AbortController,console:{error:(...args)=>logs.push(args)},fetch:async(url,init)=>{
    calls.push({url,init});if(abort)return new Promise((_,fail)=>init.signal.addEventListener('abort',()=>fail(Error('aborted'))));if(reject)throw Error('private-key connection failed');return{ok:status===200,status,headers:new Headers(headers),json:async()=>{if(payload==='invalid')throw Error('invalid');return payload}};
  }});
  return {...api,calls,logs};
}
test('server configuration uses only the new private key and current free model',()=>{
  const h=provider();assert.equal(h.readGroqConfig().model,'openai/gpt-oss-20b');assert.equal(h.readGroqConfig().apiKey,'private-key');assert.equal(provider({env:{}}).readGroqConfig(),null);
  assert.equal(provider({env:{GROQ_API_KEY:'private-key',GROQ_MODEL:'https://evil.example'}}).readGroqConfig().model,'openai/gpt-oss-20b');
});
test('the real adapter sends the Groq protocol with bounded reasoning and preserves history roles',async()=>{
  const h=provider();const out=await h.askGroq(h.readGroqConfig(),'system',[{role:'user',content:'old question'},{role:'assistant',content:'old answer'}],'question');assert.equal(out.kind,'ok');
  const {url,init}=h.calls[0],body=JSON.parse(init.body);assert.equal(url,'https://api.groq.com/openai/v1/chat/completions');assert.equal(init.headers.Authorization,'Bearer private-key');assert.equal(init.redirect,'error');
  assert.deepEqual(body.messages,[{role:'system',content:'system'},{role:'user',content:'old question'},{role:'assistant',content:'old answer'},{role:'user',content:'question'}]);assert.equal(body.model,'openai/gpt-oss-20b');assert.equal(body.reasoning_effort,'low');assert.equal(body.include_reasoning,false);assert.equal(body.max_completion_tokens,1280);assert.equal(h.logs.length,0);
});
test('429 passes bounded Retry-After without reading or leaking upstream error bodies',async()=>{
  const h=provider({status:429,headers:{'retry-after':'9999'},payload:{error:{message:'private-key'}}});const out=await h.askGroq(h.readGroqConfig(),'system',[],'question');assert.equal(out.kind,'rate_limited');assert.equal(out.retryAfterSeconds,600);assert.equal(h.calls.length,1);assert.equal(JSON.stringify(out).includes('private-key'),false);
});
test('provider 500/network failures, missing content and malformed JSON become safe outcomes',async()=>{
  for(const options of [{status:500},{reject:true},{payload:{}},{payload:'invalid'},{payload:{choices:[{message:{content:null}}]}}]){const h=provider(options);const out=await h.askGroq(h.readGroqConfig(),'s',[],'q');assert.ok(['provider_unavailable','empty_response'].includes(out.kind));assert.equal(JSON.stringify(out).includes('private-key'),false)}
});
test('the provider abort budget settles a stalled call',async()=>{
  const h=provider({abort:true});assert.equal((await h.askGroq(h.readGroqConfig(),'s',[],'q')).kind,'timeout');
});
test('only final message content is returned, with private reasoning removed and reply length capped',async()=>{
  const h=provider({payload:{choices:[{message:{reasoning:'secret reasoning',content:'<think>private</think>Final answer. '+ 'word '.repeat(1000)},finish_reason:'length'}]}});const out=await h.askGroq(h.readGroqConfig(),'s',[],'q');assert.equal(out.kind,'ok');assert.equal(out.reply.includes('private'),false);assert.equal(out.reply.includes('secret'),false);assert.ok(out.reply.length<=2000);
});
function route({outcome={kind:'ok',reply:'Use your link.',model:'openai/gpt-oss-20b'},authThrow=false,noUser=false,configThrow=false,durable=false,local=false,scope=false}={}) {
  let released=0,asked=0;
  class NextResponse extends Response {static json(value,init){return Response.json(value,init)}}
  const authClient={auth:{getUser:async()=>{
    if(authThrow)throw Error('auth unavailable');
    return {data:{user:noUser?null:{id:'user'}},error:null};
  }}};
  const api=loadStripped(new URL('../app/api/whisper-ai/route.ts',import.meta.url),{
    '@/shared/aiContext':extras, '@/lib/ai/server/postContext':{loadPostContext:async()=>({requested:false,sources:[],text:''}),feedContextPrompt:()=>'',rankedFeedReply:()=>null,wantsFeedContext:()=>false},
    'next/server':{NextResponse},'@supabase/supabase-js':{createClient:()=>authClient},
    '@/lib/ai/server/config':config,'@/lib/ai/server/groq':{readGroqConfig:()=>{if(configThrow)throw Error('bad config');return{apiKey:'private-key',model:'openai/gpt-oss-20b'}},askGroq:async()=>{asked++;return outcome}},
    '@/lib/ai/server/knowledge':{buildSystemPrompt:()=> 'system',classifyScope:()=>scope?'out_of_scope':'in_scope',isRefusal:value=>value==='SCOPE',OFF_TOPIC_REPLY:'Ask about Whisper.',SCOPE_SENTINEL:'SCOPE'},
    '@/lib/ai/server/rateLimit':{checkLocal:()=>local?{allowed:false,reason:'rate_limited',retryAfterSeconds:12}:{allowed:true},checkDurable:async()=>durable?{allowed:false,scope:'day',retryAfterSeconds:30}:{allowed:true},releaseLocal:()=>released++},
    '@/lib/ai/server/validate':{parseRequest:body=>typeof body?.message==='string'&&body.message?{question:body.message,history:[],context:{}}:{code:'empty'}},
  },['POST','GET'],{process:{env:{NEXT_PUBLIC_SUPABASE_URL:'url',NEXT_PUBLIC_SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'service'}},console:{error(){},warn(){}}});
  return{...api,call:(body={message:'How do coins work?'})=>api.POST({headers:new Headers({authorization:'Bearer session'}),json:async()=>body}),get released(){return released},get asked(){return asked}};
}
test('the actual route preserves successful response shape and no-store policy',async()=>{
  const h=route();const r=await h.call();assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true,reply:'Use your link.',actions:[{destination:'coins'}]});assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(h.released,1);
});
test('every route 429 uses the requested busy copy and retry metadata',async()=>{
  for(const options of [{outcome:{kind:'rate_limited',retryAfterSeconds:9}},{durable:true},{local:true}]){const h=route(options);const r=await h.call();assert.equal(r.status,429);const body=await r.json();assert.equal(body.message,busy);assert.equal(body.retryable,true);assert.ok(r.headers.get('retry-after'))}
});
test('auth, configuration, network and provider errors never crash the route',async()=>{
  for(const options of [{authThrow:true},{configThrow:true},...['provider_unavailable','timeout','authentication_error','model_unavailable','empty_response'].map(kind=>({outcome:{kind}}))]){const h=route(options);const r=await h.call();assert.ok(r.status>=500);assert.equal((await r.json()).message,unavailable)}
});
test('scope, authentication and validation guards still prevent model requests',async()=>{
  const signedOut=route({noUser:true});assert.equal((await signedOut.call()).status,401);assert.equal(signedOut.asked,0);
  const empty=route();assert.equal((await empty.call({message:''})).status,400);assert.equal(empty.asked,0);
  const unrelated=route({scope:true});assert.equal((await unrelated.call()).status,200);assert.equal(unrelated.asked,0);assert.equal(unrelated.released,1);
});
function client(native,{status=200,body={ok:true,reply:'Answer'},reject=false,invalid=false}={}) {
  const calls=[];const api=loadStripped(new URL(native?'../whisper-native/lib/whispersAi.ts':'../lib/ai/whispersAi.ts',import.meta.url),{
    '@/lib/localePreferences':{localePreferences:{getSnapshot:()=>({locale:'en'})}},
    '../../shared/aiContext':extras,
    './supabase':{authRequest:(_,run)=>run(),supabase:{auth:{getSession:async()=>({data:{session:{access_token:'user-session'}}})}}},
    '@/lib/supabase/session':{getCachedSession:async()=>({access_token:'user-session'})},
    /* The native client resolves its API host through lib/publicUrls.ts (the
       migration's single source of truth), so the harness stubs that module
       instead of relying on an inlined EXPO_PUBLIC_* value. */
    './publicUrls':{apiUrl:()=>'https://whisper.test',siteUrl:()=>'https://whisper.test'},
  },['askWhispersAi'],{process:{env:{EXPO_PUBLIC_API_URL:'https://whisper.test/'}},AbortController,fetch:async(url,init)=>{calls.push({url,init});if(reject)throw Error('network');return{ok:status===200,status,json:async()=>{if(invalid)throw Error('gateway');return body}}}});
  return{...api,calls};
}
test('web and native call only the shared Next.js route and keep their existing envelopes',async()=>{
  for(const native of [false,true]){const h=client(native);const result=await h.askWhispersAi({message:'question',history:[{role:'assistant',content:'orphan'},{role:'user',content:'prior'}]});assert.equal(result.ok,true);assert.equal(result.reply,'Answer');assert.equal(h.calls[0].url,native?'https://whisper.test/api/whisper-ai':'/api/whisper-ai');assert.equal(h.calls[0].init.headers.Authorization,'Bearer user-session');assert.equal(JSON.parse(h.calls[0].init.body).history.length,1)}
});
test('both clients show exact 429 and outage messages even for non-JSON gateway responses',async()=>{
  for(const native of [false,true])for(const options of [{status:429,invalid:true},{status:500,body:{message:'raw server details'}},{status:500,body:{retryable:'yes'}},{reject:true},{invalid:true}]){const h=client(native,options);const result=await h.askWhispersAi({message:'question'});assert.equal(result.ok,false);assert.equal(result.message,options.status===429?busy:unavailable);assert.equal(result.retryable,true)}
});
test('provider code and secrets stay off both clients, and the old endpoint is just a compatibility alias',()=>{
  for(const path of ['lib/ai/whispersAi.ts','whisper-native/lib/whispersAi.ts']){const source=readFileSync(new URL('../'+path,import.meta.url),'utf8');assert.doesNotMatch(source,/process\.env\.GROQ_API_KEY|api\.groq\.com/i)}
  const alias=readFileSync(new URL('../app/api/whispers-ai/route.ts',import.meta.url),'utf8');assert.match(alias,/export \{ POST, GET \} from "\.\.\/whisper-ai\/route"/);
});

test('both clients carry only the selected post ID and render validated navigation/source metadata',async()=>{
  const postId='11111111-1111-4111-8111-111111111111';
  for(const native of [false,true]){
    const h=client(native,{body:{ok:true,reply:'Let’s unpack this ✨',actions:[{destination:'coins',url:'https://evil.test'},{destination:'__proto__'}],sources:[{postId,excerpt:'Public text'},{postId:'javascript:evil',excerpt:'unsafe'}]}});
    const result=await h.askWhispersAi({message:'Explain this',context:{page:'feed',postId}});
    assert.equal(JSON.parse(h.calls[0].init.body).context.postId,postId);
    assert.equal(result.actions.length,1);assert.equal(result.actions[0].destination,'coins');assert.equal(result.sources.length,1);assert.equal(result.sources[0].postId,postId);
    assert.equal(JSON.stringify(result).includes('evil.test'),false);
  }
});
