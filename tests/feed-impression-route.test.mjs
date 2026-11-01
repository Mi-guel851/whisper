import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as crypto from 'node:crypto';
import { loadStripped } from '../whisper-native/tests/helpers/load-stripped.mjs';
const post='00000000-0000-4000-8000-000000000001', event='00000000-0000-4000-8000-000000000002', user='00000000-0000-4000-8000-000000000003';
function harness({receipt,dbError,authUser,guard=null}={}){
 const calls=[];const json=(body,{status=200,headers={}}={})=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json',...headers}});
 const api=loadStripped(new URL('../app/api/feed/view/route.ts',import.meta.url),{
  'next/server':{NextResponse:{json}},'node:crypto':crypto,
  '@supabase/supabase-js':{createClient:()=>({auth:{getUser:async token=>{calls.push({token});return{data:{user:authUser??null}};}},rpc:async(name,args)=>{calls.push({name,args});return{error:dbError??null,data:receipt??{accepted:[event],counts:[{post_id:post,view_count:4}]}};}})},
  '@/lib/apiGuard':{clientIp:()=> 'ip',consumeLocal:()=>guard,rateLimitedResponse:()=>json({error:'rate limited'},{status:429})}
 },['POST','GET'],{Buffer,Response,process:{env:{NEXT_PUBLIC_SUPABASE_URL:'https://db.test',NEXT_PUBLIC_SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'server-secret',NODE_ENV:'production'}}});
 const req=(body={events:[{postId:post,eventId:event}]},{cookie,token}={})=>({json:async()=>body,headers:new Headers(token?{authorization:`Bearer ${token}`} : {}),cookies:{get:name=>name==='whisper-visitor-v2'&&cookie?{value:cookie}:undefined}});
 return{api,calls,req};
}
test('guest records through transactional RPC and receives signed HttpOnly cookie',async()=>{
 const h=harness(),response=await h.api.POST(h.req());assert.equal(response.status,200);assert.equal((await response.json()).counts[0].view_count,4);
 const call=h.calls.find(c=>c.name);assert.equal(call.name,'record_feed_view_events');assert.equal(call.args.p_viewer_id,null);assert.match(call.args.p_visitor_key,/^[a-f0-9-]{36}$/);
 const cookie=response.headers.get('set-cookie');assert.match(cookie,/whisper-visitor-v2=[a-f0-9-]{36}\.[a-f0-9]{64};/);assert.match(cookie,/HttpOnly; SameSite=Lax; Secure/);
 const again=await h.api.POST(h.req(undefined,{cookie:cookie.split(';')[0].split('=')[1]}));assert.equal(again.headers.get('set-cookie'),null);assert.equal(h.calls.at(-1).args.p_visitor_key,call.args.p_visitor_key);
});
test('body identity and forged guest cookies are never trusted',async()=>{
 const h=harness({authUser:{id:user}});await h.api.POST(h.req({events:[{postId:post,eventId:event}],viewerId:post,userId:post},{token:'valid'}));
 assert.equal(h.calls[0].token,'valid');assert.equal(h.calls[1].args.p_viewer_id,user);assert.equal(h.calls[1].args.p_visitor_key,null);
 const g=harness();await g.api.POST(g.req(undefined,{cookie:`${post}.${'0'.repeat(64)}`}));assert.notEqual(g.calls[0].args.p_visitor_key,post);
});
test('missing migration and malformed DB receipts fail rather than acknowledge an unrecorded view',async()=>{
 for(const options of [{dbError:{code:'PGRST202'}},{receipt:{}},{receipt:{counts:[]}}]){
  const h=harness(options),r=await h.api.POST(h.req());assert.equal(r.status,503);assert.equal((await r.json()).accepted,undefined);
 }
});
test('legacy clients are supported; invalid IDs are never sent to SQL',async()=>{
 const h=harness();const r=await h.api.POST(h.req({postIds:[post,'invalid']}));assert.equal(r.status,200);assert.equal(h.calls[0].args.p_events.length,1);assert.match(h.calls[0].args.p_events[0].eventId,/^[a-f0-9-]{36}$/);
 const bad=await h.api.POST(h.req({postIds:['invalid']}));assert.equal((await bad.json()).accepted.length,0);assert.equal(h.calls.length,1);
});
test('rate limit does not claim success; health check is read only',async()=>{
 const h=harness({guard:{}}),r=await h.api.POST(h.req());assert.equal(r.status,429);assert.equal(h.calls.length,0);
 const healthy=harness();assert.equal((await healthy.api.GET()).status,200);assert.equal(healthy.calls[0].args.p_events.length,0);
});
test('an expired account token is retried instead of becoming a separately counted guest',async()=>{
 const h=harness();const result=await h.api.POST(h.req(undefined,{token:'expired'}));
 assert.equal(result.status,503);assert.equal(h.calls.filter(call=>call.name).length,0);assert.equal(result.headers.get('set-cookie'),null);
});
