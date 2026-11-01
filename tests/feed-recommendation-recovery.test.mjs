import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const load = require('../whisper-native/tests/helpers/load-tsx.cjs');
const file = name => fileURLToPath(new URL(`../lib/${name}.ts`,import.meta.url));
const deadline = load(file('requestDeadline'),{});
function harness(result) {
  const calls=[];
  const api=load(file('feedRecommendations'),{
    '@/lib/supabase/client':{supabase:{rpc:async()=>result}},
    '@/lib/feedApi':{withFeedAuthorIdentity:async rows=>rows,fetchFeedPage:async(query,offset,limit)=>{calls.push({offset,limit});return{mode:'rpc',rows:[{id:'fallback'}],hasMore:true}}},
    '@/lib/requestDeadline':deadline,
  });
  return{api,calls};
}
test('expired ranking sessions and transient/schema errors recover posts instead of rejecting the initial loader',async()=>{
  for(const code of ['22023','57014','PGRST202','42883']){
    const h=harness({data:null,error:{code}});
    const page=await h.api.fetchRecommendedFeedPage({sessionId:'expired',cursor:20},20,20);
    assert.equal(page.rows[0].id,'fallback');assert.equal(page.recommendation,null);assert.deepEqual(h.calls,[{offset:20,limit:20}]);
  }
});
test('invalid recommendation payloads recover and fallback pagination does not restart at page zero',async()=>{
  const h=harness({data:{session_id:'s',cursor:0,rows:[],has_more:'invalid'},error:null});
  assert.equal((await h.api.fetchRecommendedFeedPage(null,0,20)).recommendation,null);
  await h.api.fetchRecommendedFeedPage(null,20,20);
  assert.deepEqual(h.calls.map(x=>x.offset),[0,20]);
});
test('valid ranking pages keep their cursor and avoid fallback',async()=>{
  const h=harness({data:{session_id:'s',cursor:1,rows:[{id:'ranked'}],has_more:true},error:null});
  const page=await h.api.fetchRecommendedFeedPage(null,0,20);
  assert.deepEqual(page.recommendation,{sessionId:'s',cursor:1});assert.equal(page.rows[0].id,'ranked');assert.equal(h.calls.length,0);
});
test('a stalled optional read times out and its late resolution cannot replace the recovered result',async()=>{
  let resolve;const stalled=new Promise(done=>resolve=done);
  await assert.rejects(deadline.withRequestDeadline(stalled,5),/timed out/);
  resolve('late');
  assert.equal(await deadline.withRequestDeadline(Promise.resolve('ready'),50),'ready');
});
