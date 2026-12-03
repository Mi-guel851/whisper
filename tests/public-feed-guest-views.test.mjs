import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { loadStripped } from '../whisper-native/tests/helpers/load-stripped.mjs';
const shared=loadStripped(new URL('../shared/feedImpressions.ts',import.meta.url),{},['parseImpressionReceipt','impressionEventId','publishViewCounts']);
const post='00000000-0000-4000-8000-000000000001';
for(const native of [false,true]) {
 test(`${native?'native':'web'} guest transport sends credentials; failures retain the event nonce for retry`,async()=>{
  const calls=[];let n=0;
  const supabase={auth:{getSession:async()=>({data:{session:null}})}};
  const dependency=native?'./supabase':'@/lib/supabase/client',path=native?'../whisper-native/lib/feedViewRecording.ts':'../lib/feedViewRecording.ts';
  const sharedPath=native?'../../shared/feedImpressions':'../shared/feedImpressions';
  const name=native?'recordFeedImpressions':'recordImpressions';
  const api=loadStripped(new URL(path,import.meta.url),{[dependency]:{supabase,authRequest:(_,run)=>run()},[sharedPath]:shared,...(native?{'./publicUrls':{apiUrl:()=>'https://whisper.test'}}:{})},[name],{
    AbortController,process:{env:{}},fetch:async(url,options)=>{const body=JSON.parse(options.body);calls.push({url,options,body});return{ok:true,json:async()=> ++n===1 ? {} : {accepted:body.events.map(e=>e.eventId),counts:[{post_id:post,view_count:8}]}};}
  });
  const first=await api[name]([post]);assert.equal(first.failed.length,1);const second=await api[name]([post]);assert.equal(second.failed.length,0);assert.equal(second.counts[0].view_count,8);
  assert.equal(calls[0].body.events[0].eventId,calls[1].body.events[0].eventId);assert.equal(calls[0].options.credentials,'include');assert.equal(calls[0].options.headers.Authorization,undefined);assert.match(calls[0].url,/\/api\/feed\/view$/);
 });
 test(`${native?'native':'web'} network/503 failure remains retryable`,async()=>{
  let calls=0;const dependency=native?'./supabase':'@/lib/supabase/client',sharedPath=native?'../../shared/feedImpressions':'../shared/feedImpressions';
  const api=loadStripped(new URL(native?'../whisper-native/lib/feedViewRecording.ts':'../lib/feedViewRecording.ts',import.meta.url),{
   [dependency]:{supabase:{auth:{getSession:async()=>({data:{session:{access_token:'token'}}})}},authRequest:(_,run)=>run()},[sharedPath]:shared
  },['recordImpressionEvents'],{AbortController,process:{env:{}},fetch:async()=>{if(++calls===1)throw Error('offline');return{ok:false,status:503};}});
  const events=[{postId:post,eventId:post}];assert.equal((await api.recordImpressionEvents(events)).accepted.length,0);assert.equal((await api.recordImpressionEvents(events)).accepted.length,0);
 });
}
test('guest reading stays public; only real exposed cards are observed',()=>{
 const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
 assert.match(read('components/feed/FeedPostCard.tsx'),/data-impression-post-id=\{node.id\}/);
 assert.match(read('lib/useFeedImpressions.ts'),/intersectionRect.height >= 40/);
 assert.doesNotMatch(read('app/public-feed/FeedClient.tsx'),/recordOpenedPosts\(/);
 assert.match(read('whisper-native/screens/feed/PublicFeedScreen.tsx'),/useFeedImpressionTracker\(\)/);
 assert.doesNotMatch(read('whisper-native/screens/feed/PublicFeedScreen.tsx'),/recordImpressionsNow\(/);
 assert.match(read('app/public-feed/FeedClient.tsx'),/const uid = session\?\.user\?\.id \?\? "";/);
});
test('impression transport refactoring preserves feed reader availability and search RPC execution',async()=>{
 const calls=[];
 const api=loadStripped(new URL('../lib/feedApi.ts',import.meta.url),{
  '../shared/boundedReadCache':loadStripped(new URL('../shared/boundedReadCache.ts',import.meta.url),{},['createBoundedReadCache'],{Date}),
  '@/lib/supabase/client':{supabase:{rpc:async(name,args)=>{calls.push({name,args});return{data:[],error:null};}}},
  '@/lib/offline':{isOnline:()=>true},'@/lib/feedVisibilityCore':{visiblePostsForViewer:rows=>rows},
  '@/lib/verification':{fetchPublicFeedVerifiedAuthors:async()=>new Set()},
  '@/lib/feedSearchFilters':{parseSearchQuery:()=>({}),searchRpcArgs:()=>({}),stripSearchFilters:()=>'',hasActiveFilters:()=>false,filterRowsLocally:rows=>rows},
  '@/lib/feedViewRecording':{recordImpressions:()=>{},recordImpressionEvents:()=>{}}
 },['isFeedRpcAvailable','fetchFeedPage'],{});
 assert.equal(api.isFeedRpcAvailable(),null);
 const result=await api.fetchFeedPage({sort:'new',topic:null,search:''},0,10);
 assert.equal(result.mode,'rpc');assert.equal(calls[0].name,'public_feed_search');assert.equal(api.isFeedRpcAvailable(),true);
});
