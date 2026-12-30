import { readFileSync as readCurrentFile } from "node:fs";
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { localeFeedPage } from '../../shared/localeFeedRpc.ts';
import { loadStripped,loadStrippedSource } from './helpers/load-stripped.mjs';

const read=p=>readFileSync(new URL(`../${p}`,import.meta.url),'utf8');
const part=(p,start,end)=>{const s=read(p),a=s.indexOf(start),b=s.indexOf(end,a);assert.ok(a>=0&&b>a);return s.slice(a,b);};
const missing=e=>e?.code==='PGRST202'||e?.code==='42P01';
function recommendations(result) {
  const calls=[];const api=loadStripped(new URL('../lib/feedRecommendations.ts',import.meta.url),{
    './supabase':{supabase:{rpc:(name,args)=>({abortSignal:async signal=>{assert.equal(signal.aborted,false);calls.push([name,args]);return typeof result==='function'?result(name,args):result;}})}},
    './feed':{fetchFeedPage:async()=>({mode:'rpc',rows:[{id:'legacy'}],hasMore:false}),hydrateRecommendationRows:async rows=>rows},
    './errors':{isMissingSchema:missing},
    './localePreferences':{localePreferences:{getDeviceLanguages:()=> ['en']}},
    '../../shared/localeFeedRpc':{localeFeedPage},
  },['fetchRecommendedFeedPage','recordFeedInterest'],{AbortController});return {api,calls};
}
test('recommendation pages preserve server order and pass the opaque session/cursor back unchanged',async()=>{
  const h=recommendations({data:{session_id:'session',cursor:60,has_more:true,rows:[{id:'b'},{id:'a'}]},error:null});
  const page=await h.api.fetchRecommendedFeedPage({sessionId:'session',cursor:30},30,30);
  assert.equal(page.rows.map(r=>r.id).join(','),'b,a');assert.equal(page.recommendation.cursor,60);assert.equal(page.hasMore,true);
  assert.equal(h.calls[0][1].p_session,'session');assert.equal(h.calls[0][1].p_cursor,30);
});
test('only a missing deployment uses the legacy feed; connection/authorization failures stay errors',async()=>{
  const old=recommendations({error:{code:'PGRST202'}});assert.equal((await old.api.fetchRecommendedFeedPage(null,30,0)).rows[0].id,'legacy');
  await old.api.fetchRecommendedFeedPage(null,30,30);assert.equal(old.calls.length,2, "locale RPC falls back once before selecting legacy deployment mode");
  const dead=recommendations({error:{code:'42501',message:'no session'}});await assert.rejects(dead.api.fetchRecommendedFeedPage(null,30,0));
});
test('malformed recommendation responses fail instead of silently reporting a successful empty page',async()=>{
  const h=recommendations({data:{rows:[],cursor:-1},error:null});await assert.rejects(h.api.fetchRecommendedFeedPage(null,30,0),/invalid page/);
});
test('feedback names its account owner and bounds each native batch to forty public events',async()=>{
  const h=recommendations({data:null,error:null});await h.api.recordFeedInterest('viewer',Array.from({length:100},(_,i)=>({post_id:String(i),kind:'read'})));
  assert.equal(h.calls[0][1].p_owner,'viewer');assert.equal(h.calls[0][1].p_events.length,40);
});
test('visibility accounting distinguishes a pause from a quick skip and ignores background time',()=>{
  let now=0;const events=[];const {createFeedInterestTracker}=loadStripped(new URL('../lib/feedInterest.ts',import.meta.url),{},['createFeedInterestTracker']);
  const tracker=createFeedInterestTracker(batch=>events.push(...batch),()=>now);
  tracker.update(['read']);now=2000;tracker.update(['skip']);now=2600;tracker.update([]);
  assert.equal(events.map(e=>e.kind).join(','),'read,skip');
  tracker.update(['background']);tracker.reset();now=100000;tracker.update([]);assert.equal(events.length,2);
  tracker.update(['tiny']);now+=100;tracker.update([]);assert.equal(events.length,2);
});
test('a retained row is recorded once and the tracker forgets old dedup state after two thousand rows',()=>{
  let now=0;let count=0;const {createFeedInterestTracker}=loadStripped(new URL('../lib/feedInterest.ts',import.meta.url),{},['createFeedInterestTracker']);
  const tracker=createFeedInterestTracker(batch=>count+=batch.length,()=>now);
  tracker.update(['a']);now+=2000;tracker.update([]);tracker.update(['a']);now+=2000;tracker.update([]);assert.equal(count,1);
  for(let n=0;n<2100;n++){tracker.update([String(n)]);now+=2000;tracker.update([]);}
  tracker.update(['a']);now+=2000;tracker.update([]);assert.equal(count,2102);
});
test('profile identity hydration strips real labels/avatars/links without querying registered profiles',async()=>{
  const source=part('lib/feed.ts','async function withAuthorIdentity','export type FeedSort');
  const api=loadStrippedSource(source,{},['withAuthorIdentity'],{renderableFeedRows:rows=>rows,supabase:{from(){throw new Error('registered identity query');}}});
  const input={id:'post',author_id:'person',body:'public text',is_anonymous:false,author_display_name:'Registered Name',author_username:'real_handle',author_avatar_url:'face',whisper_link:'/u/real_handle'};
  const [row]=await api.withAuthorIdentity([input],true);assert.equal(row.is_anonymous,true);assert.equal(row.author_username,null);assert.equal(row.author_display_name,null);assert.equal(row.author_avatar_url,null);assert.equal(row.whisper_link,'');assert.equal(input.author_username,'real_handle');
});
function repost(result,{stored=false}={}) {
  const calls=[];const supabase={rpc:async(name,args)=>{calls.push([name,args]);return result;},from(table){
    const q={select(){return q;},eq(){return q;},insert(){return q;},delete(){return q;},
      maybeSingle:async()=>({data:table==='public_feed_posts'?{id:'post',expires_at:'2099-01-01'}:stored?{post_id:'post'}:null,error:null}),
      then:(ok,bad)=>Promise.resolve({data:[],error:null}).then(ok,bad)};return q;
  }};
  const api=loadStrippedSource('let repostsAvailable=null;\n'+part('lib/feed.ts','export async function toggleRepost','/** Maps quoting'),{},['toggleRepost'],{supabase,isMissingSchema:missing});return{api,calls};
}
test('repost RPC sends a desired state and returns the confirmed server state',async()=>{
  const h=repost({data:true,error:null});assert.equal(await h.api.toggleRepost('post','viewer',false),true);assert.equal(h.calls[0][1].p_reposted,true);
  const undo=repost({data:false,error:null});assert.equal(await undo.api.toggleRepost('post','viewer',true),false);assert.equal(undo.calls[0][1].p_reposted,false);
});
test('repost summaries batch large reads and leave failed reads unknown instead of clearing a confirmed repost',async()=>{
  const calls=[];let failed=false;
  const supabase={rpc:async(name,args)=>{calls.push(args.p_ids);return failed?{error:{code:'503'}}:{data:args.p_ids.map(id=>({post_id:id,repost_count:0,viewer_reposted:id==='p61'})),error:null};},from(){throw new Error('unbounded repost identity query');}};
  const api=loadStrippedSource('let repostsAvailable=null;\n'+part('lib/feed.ts','export async function fetchRepostStates','/** Toggles repost'),{},['fetchRepostStates'],{supabase,isMissingSchema:missing});
  const result=await api.fetchRepostStates(Array.from({length:125},(_,i)=>`p${i}`),'viewer');
  assert.equal(calls.length,3);assert.ok(calls.every(ids=>ids.length<=60));assert.equal(Object.keys(result.counts).length,125);assert.ok(result.mine.has('p61'));
  failed=true;const unknown=await api.fetchRepostStates(['p61'],'viewer');assert.equal(unknown.counts.p61,undefined);
});
test('an unknown repost read preserves a confirmed row while a successful zero read can clear it',async()=>{
  let counts={post:4},mine={post:true},known=false;const writes=[];
  const store={get:id=>({repostCount:counts[id],reposted:mine[id]}),patch:(id,partial)=>{if('repostCount' in partial)counts[id]=partial.repostCount;if('reposted' in partial)mine[id]=partial.reposted;}};
  const api=loadStrippedSource(part('lib/useFeedEngagement.ts','  const markReposts = useCallback(','  useEffect(() => subscribeOwnPosts'),{},['markReposts'],{
    useCallback:fn=>fn,viewerId:'viewer',repostsInFlight:{current:new Set()},areRepostsAvailable:()=>true,
    fetchRepostStates:async()=>({counts:known?{post:0}:{},mine:new Set()}),
    store,confirmServerRepost:(id,state)=>writes.push([id,state]),
  });
  await api.markReposts([{id:'post'}]);assert.equal(counts.post,4);assert.equal(mine.post,true);assert.equal(writes.length,0);
  known=true;await api.markReposts([{id:'post'}]);assert.equal(counts.post,0);assert.equal(mine.post,false);assert.equal(writes.length,1);
});
test('reposts reject transport failures/malformed acknowledgements and never claim an unwritten legacy insert',async()=>{
  await assert.rejects(repost({data:null,error:{code:'503',message:'offline'}}).api.toggleRepost('post','viewer',false),/offline/);
  await assert.rejects(repost({data:null,error:null}).api.toggleRepost('post','viewer',false),/confirmed/);
  await assert.rejects(repost({error:{code:'PGRST202'}}).api.toggleRepost('post','viewer',false),/didn't save/);
  assert.equal(await repost({error:{code:'PGRST202'}}).api.toggleRepost('post','viewer',true),false);
});
test('quote publishing sends its original reference to the actual post endpoint and retains the confirmed FK',async()=>{
  let payload;const api=loadStrippedSource(part('lib/feed.ts','export async function createFeedPost','/**\n * Records feed impressions'),{},['createFeedPost'],{
    /* Publishing invalidates the cached thread reads; the store itself is module
       state this slice does not carry. */
    threadReads:{invalidate(){}},
    apiBase:()=> 'https://whisper.test',fetch:async(url,options)=>{payload=JSON.parse(options.body);assert.equal(url,'https://whisper.test/api/coins/feed-post');return{ok:true,status:200,json:async()=>({post:{id:'quote',quote_post_id:'original',body:'comment'}})};},
  });const result=await api.createFeedPost({body:'comment',quotePostId:'original'},'token');assert.equal(payload.quotePostId,'original');assert.equal(result.post.quote_post_id,'original');
});
function photos({status=200,mime='image/jpeg',size=1024}={}) {
  const calls=[];const fs={cacheDirectory:'file:///cache/',makeDirectoryAsync:async()=>{},readDirectoryAsync:async()=>[],deleteAsync:async uri=>calls.push(['delete',uri]),
    downloadAsync:async(url,uri,options)=>{calls.push(['download',url,options]);return{status,headers:{'Content-Type':mime}};},getInfoAsync:async()=>({exists:true,size}),moveAsync:async options=>calls.push(['move',options])};
  const api=loadStripped(new URL('../lib/feedPhotoActions.ts',import.meta.url),{
    'expo-file-system/legacy':fs,'expo-clipboard':{},'expo-sharing':{},'./safeMediaLibrary':{},'./feed':{publicFeedPhotoUrl:(id,index)=>`https://whisper.test/api/feed/photo?post=${id}&index=${index}`},
    './supabase':{authRequest:(_,run)=>run(),supabase:{auth:{getSession:async()=>({data:{session:{access_token:'owned-session'}}})}}},
  },['downloadPublicFeedPhoto']);return{api,calls};
}
const uuid='11111111-1111-4111-8111-111111111111';
test('photo exports download only a validated public proxy URL and retain account authorization',async()=>{
  const h=photos();const photo=await h.api.downloadPublicFeedPhoto(uuid,1);assert.equal(photo.mimeType,'image/jpeg');assert.ok(photo.uri.endsWith('.jpg'));assert.equal(h.calls[0][2].headers.Authorization,'Bearer owned-session');
  await assert.rejects(h.api.downloadPublicFeedPhoto('file:///private/secret',0),/Invalid/);await assert.rejects(h.api.downloadPublicFeedPhoto(uuid,99),/Invalid/);
});
test('protected/unavailable, oversized and nonimage responses never reach photo actions',async()=>{
  for(const options of [{status:404},{mime:'application/json'},{size:9*1024*1024}]){const h=photos(options);await assert.rejects(h.api.downloadPublicFeedPhoto(uuid));assert.equal(h.calls.filter(c=>c[0]==='move').length,0);assert.ok(h.calls.some(c=>c[0]==='delete'));}
});
test('native menus retain their close state, quote navigation, anonymous reply/quote attribution and protected-image branch',()=>{
  const card=read('components/feed/FeedCard.tsx'),photo=read('components/feed/PhotoWhisper.tsx'),profile=read('screens/profile/ProfileScreen.tsx');
  assert.match(card,/kind:"closed"/);assert.match(card,/<FeedRepostMenu/);assert.match(card,/onQuote,/);
  assert.ok(photo.indexOf('<PhotoContextMenu')>photo.indexOf('if (isOrdinary)'));assert.match(photo,/showPhoto && protection.ready/);
  assert.doesNotMatch(profile,/Reply to @|const usernames:|select\("id,username"\)/);
  assert.match(profile,/anonNameFor\(parent.author_id\)/);assert.match(profile,/profile_reposted/);
  assert.match(read('components/profile/ProfileTabBar.tsx'),/const name = useAnonName\(authorId\)/);
  const web=readFileSync(new URL('../../components/profile/ProfileContent.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(web,/select\("id,username,display_name,avatar_url"\)|is_anonymous: false/);
  assert.match(web,/supabase.rpc\("profile_feed_page"/);
  const feed=read('screens/feed/PublicFeedScreen.tsx');assert.doesNotMatch(feed,/createFeedRanker|diversifyFeedPage/);assert.match(feed,/const rankedPosts = visiblePosts/);
});
test('migration scopes sessions/feedback to the viewer, bounds candidates, continues older windows and excludes private data',()=>{
  const sql=readFileSync(new URL('../../supabase/migrations/202610310006_personalized_feed_and_reposts.sql',import.meta.url),'utf8');
  assert.match(sql,/viewer_id = v_viewer/);assert.match(sql,/p_owner is distinct from v_viewer/);assert.match(sql,/limit 1200/);assert.match(sql,/\(p.created_at,p.id\) < \(v_before,v_before_id\)/);
  assert.match(sql,/feed_post_available\(p.id\)/);assert.match(sql,/has_more/);assert.match(sql,/feed_public_rows\(array\[page.id\],true\)/);
  assert.doesNotMatch(sql,/from public\.(messages|conversations|anonymous_sender_reveals|private_profiles)/i);
});

test("expired ranking sessions remain errors rather than appending a new session from zero", async () => {
const {localeFeedPage: readLocalePage} = await import("../../shared/localeFeedRpc.ts"); const calls = []; const result = await readLocalePage(async (name, args) => { calls.push([name,args]); return calls.length === 1 ? {data:null,error:{code:"22023"}} : {data:{session_id:"fresh",cursor:1,rows:[]},error:null}; }, {p_session:"expired",p_cursor:60}, ["fr"]); assert.equal(calls.length,2); assert.equal(calls[1][1].p_session,null); assert.equal(calls[1][1].p_cursor,0); assert.equal(result.data.session_id,"fresh");
});
test('interest retries preserve the idempotency key',async()=>{
 const h=recommendations({data:null,error:null});
 await h.api.recordFeedInterest('viewer',[{post_id:'post',kind:'read',event_id:'event-1'}]);
 assert.equal(h.calls[0][1].p_events[0].event_id,'event-1');
});
test('feedback transport aborts on deadline and releases its timer',async()=>{
 let deadline,cleared=false,signal;
 const api=loadStripped(new URL('../lib/feedRecommendations.ts',import.meta.url),{
  './supabase':{supabase:{rpc:()=>({abortSignal:s=>{signal=s;return new Promise(resolve=>s.addEventListener('abort',()=>resolve({error:{code:'ABORT'}})))}})}},
  './feed':{},'./errors':{isMissingSchema:missing},
    './localePreferences':{localePreferences:{getDeviceLanguages:()=> ['en']}},
    '../../shared/localeFeedRpc':{localeFeedPage},
 },['recordFeedInterest','newFeedInterestId'],{AbortController,setTimeout:fn=>{deadline=fn;return 1},clearTimeout:()=>{cleared=true}});
 const pending=api.recordFeedInterest('viewer',[{post_id:'post',kind:'open'}]);deadline();
 await assert.rejects(pending,e=>e.code==='ABORT');assert.equal(signal.aborted,true);assert.equal(cleared,true);
 assert.match(api.newFeedInterestId(),/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
});
