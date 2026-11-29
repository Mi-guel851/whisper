import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStripped, loadStrippedSource } from './helpers/load-stripped.mjs';
const read=p=>readFileSync(new URL(`../${p}`,import.meta.url),'utf8');
const root=p=>new URL(`../../${p}`,import.meta.url);
const variants=loadStripped(root('lib/feedPhotoVariants.ts'),{},['feedPhotoThumbnailUrl','FEED_PHOTO_TRANSFORM'],{URL});
const original='https://res.cloudinary.com/whisper/image/upload/v123/whisper/feed-photos/owner/photo.jpg';
test('timeline rendition is a fixed bounded still frame and preserves the original asset/version',()=>{
  const uri=variants.feedPhotoThumbnailUrl(original);assert.ok(uri.includes('/pg_1,c_fill,w_960,h_640,q_auto:good,f_webp/v123/'));assert.ok(uri.endsWith('/owner/photo.jpg'));assert.equal(original.includes('w_960'),false);
  for(const url of ['https://other.example/image/upload/v123/a.jpg','http://res.cloudinary.com/x/image/upload/v1/a.jpg',original+'?secret=value',original+'#fragment','https://user:password@res.cloudinary.com/x/image/upload/v1/a.jpg','https://res.cloudinary.com/x/image/upload/w_400/v1/a.jpg'])assert.equal(variants.feedPhotoThumbnailUrl(url),null);
});
test('only inline photo URLs request renditions; gallery URLs preserve originals and indexes',()=>{
  const source=read('lib/feed.ts');const start=source.indexOf('export function publicFeedPhotoUrl(');const end=source.indexOf('\n}',start)+2;
  const api=loadStrippedSource(source.slice(start,end),{},['publicFeedPhotoUrl'],{apiBase:()=> 'https://whisper.test'});
  assert.equal(api.publicFeedPhotoUrl('a b'), 'https://whisper.test/api/feed/photo?post=a%20b');
  assert.equal(api.publicFeedPhotoUrl('post',2,'feed'), 'https://whisper.test/api/feed/photo?post=post&index=2&variant=feed');
  assert.equal(api.publicFeedPhotoUrl('post',2), 'https://whisper.test/api/feed/photo?post=post&index=2');
});
function routeHarness({post=true,once=false,expired=false,blocked=false,refuseVariant=false}={}){
  const fetched=[];const p={id:'11111111-1111-4111-8111-111111111111',author_id:'owner',is_view_once:!once?false:true,image_path:original,expires_at:expired?'2000-01-01T00:00:00Z':'2099-01-01T00:00:00Z'};
  class NextResponse extends Response{static json(value,options){return new NextResponse(JSON.stringify(value),{...options,headers:{'content-type':'application/json'}})}}
  const supabase={auth:{getUser:async()=>({data:{user:{id:'viewer'}}})},from:()=>({select(){return this},or(){return this},limit:async()=>({data:blocked?[{user_id:'viewer'}]:[],error:null})})};
  const api=loadStripped(root('app/api/feed/photo/route.ts'),{
    '@/lib/feedThumbnail': {makeFeedThumbnail:async bytes=>({bytes,contentType:'image/webp'})},
    'next/server':{NextResponse},'@supabase/supabase-js':{createClient:()=>supabase},'@/lib/feedPhotoVariants':variants,
    '@/lib/cloudinary.server':{fetchCloudinaryImage:async url=>{fetched.push(url);return refuseVariant&&url!==original?null:{bytes:new Uint8Array([1,2,3]).buffer,contentType:'image/webp'}}},
    '@/lib/apiGuard':{clientIp:()=>'',consumeLocal:()=>null,consume:async()=>null,rateLimitedResponse:()=>new NextResponse('',{status:429})},
    '@/lib/postPreview':{getPublicPost:async()=>post?p:null,feedPhotoSource:path=>path===original?'cloudinary':null,POST_ID:/^[\da-f-]{36}$/i},
    '@/lib/serverCloudinarySweep':{drainCloudinaryDeletionQueueSoon(){}},'@/lib/serverFeedExpirySweep':{sweepExpiredFeedPostsSoon(){}},
  },['GET'],{process:{env:{NEXT_PUBLIC_SUPABASE_URL:'url',NEXT_PUBLIC_SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'server'}},AbortSignal,Response});
  return{fetched,get:query=>api.GET({nextUrl:new URL(`https://whisper.test/api/feed/photo?post=${p.id}${query}`),headers:new Headers(blocked?{authorization:'Bearer session'}:{})})};
}
test('the GET reader selects a thumbnail only after the existing authorization checks and keeps no-store',async()=>{
  const h=routeHarness();const response=await h.get('&variant=feed');assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(h.fetched[0],variants.feedPhotoThumbnailUrl(original));
});
test('original gallery reads stay original and transformation refusal falls back without changing authorization',async()=>{
  const normal=routeHarness();await normal.get('');assert.equal(normal.fetched.join(''),original);
  const fallback=routeHarness({refuseVariant:true});assert.equal((await fallback.get('&variant=feed')).status,200);assert.equal(fallback.fetched.length,2);assert.equal(fallback.fetched[1],original);
});
test('thumbnail requests cannot bypass view-once, hidden/expired posts, blocks or variant validation',async()=>{
  for(const options of [{once:true},{post:false},{expired:true},{blocked:true}]){const h=routeHarness(options);const response=await h.get('&variant=feed');assert.notEqual(response.status,200);assert.equal(h.fetched.length,0)}
  const h=routeHarness();assert.equal((await h.get('&variant=arbitrary')).status,400);assert.equal(h.fetched.length,0);
});
function hooks(){const values=[];let index=0;return{React:{memo:fn=>fn,useState(initial){const at=index++;if(!(at in values))values[at]=typeof initial==='function'?initial():initial;return[values[at],next=>{values[at]=typeof next==='function'?next(values[at]):next}]},useRef(initial){const at=index++;if(!(at in values))values[at]={current:initial};return values[at]}},useMemo:fn=>fn(),useRef(initial){const at=index++;if(!(at in values))values[at]={current:initial};return values[at]},begin(){index=0}}}
test('a recycled photo selects the first image immediately and stale gallery callbacks cannot open the next post',()=>{
  const source=read('components/feed/PhotoWhisper.tsx');const start=source.indexOf('  const [gallery, setGallery]');const end=source.indexOf('  const online =',start);const h=hooks();
  const api=loadStrippedSource('function fixture(postId: string) {\n'+source.slice(start,end)+'\nreturn { ordinaryIndex, viewerOpen, setViewerOpen, setOrdinaryIndex };}',{},['fixture'],{React:h.React});
  const render=id=>{h.begin();return api.fixture(id)};let a=render('a');a.setOrdinaryIndex(3);a.setViewerOpen(true);a=render('a');assert.equal(a.ordinaryIndex,3);assert.equal(a.viewerOpen,true);
  let b=render('b');assert.equal(b.ordinaryIndex,0);assert.equal(b.viewerOpen,false);a.setViewerOpen(true);b=render('b');assert.equal(b.viewerOpen,false);
});
test('native image recycling rejects late A → B → A callbacks without remounting the native image',()=>{
  const source=read('components/TimelineImage.tsx');const start=source.indexOf('export const TimelineImage');const end=source.indexOf('  return <Image',start);const h=hooks();let events=0;
  const api=loadStrippedSource(source.slice(start,end)+'return { handleError, handleLoad };\n});',{},['TimelineImage'],{React:h.React,useMemo:h.useMemo,useRef:h.useRef});
  const render=uri=>{h.begin();return api.TimelineImage({uri,onError:()=>events++,onLoad:()=>events++})};const first=render('a');render('b');const latest=render('a');first.handleError({});first.handleLoad({});assert.equal(events,0);latest.handleLoad({});assert.equal(events,1);
  assert.match(source,/recyclingKey=\{uri\}/);assert.match(source,/cachePolicy=\{props.cachePolicy \?\? "disk"\}/);assert.match(source,/autoplay=\{false\} transition=\{0\}/);assert.doesNotMatch(source,/key=|useState|SkeletonBox|onDisplay/);
});
function scrollHarness(){const holds=new Set(),timers=new Set();const api=loadStripped(new URL('../lib/feedScrollWork.ts',import.meta.url),{'./uiWork':{pauseUiWork:key=>holds.add(key),resumeUiWork:key=>holds.delete(key)}},['createFeedScrollWork'],{setTimeout:fn=>{timers.add(fn);return fn},clearTimeout:fn=>timers.delete(fn)});return{work:api.createFeedScrollWork('feed'),holds,timers,flush(){for(const fn of [...timers]){timers.delete(fn);fn()}}}}
test('drag-to-momentum keeps nonurgent work paused until the fling ends, without a per-frame callback',()=>{
  const h=scrollHarness();h.work.onScrollBeginDrag();h.work.onScrollEndDrag();h.work.onMomentumScrollBegin();h.flush();assert.equal(h.holds.size,1);h.work.onMomentumScrollEnd();assert.equal(h.holds.size,0);assert.equal(h.timers.size,0);
});
test('short drag, blur and background release scroll holds and pending timers',()=>{
  const h=scrollHarness();h.work.onScrollBeginDrag();h.work.onScrollEndDrag();h.flush();assert.equal(h.holds.size,0);h.work.onMomentumScrollBegin();h.work.release();assert.equal(h.holds.size,0);assert.equal(h.timers.size,0);
  const source=read('screens/feed/PublicFeedScreen.tsx');assert.match(source,/state !== "active"\) scrollWork.release/);assert.match(source,/maxItemsInRecyclePool=\{FEED_BUDGET.recyclePool\}/);assert.match(source,/drawDistance=\{FEED_BUDGET.drawDistance\}/);assert.doesNotMatch(source,/5 \* 60 \* 1000/);assert.match(source,/if \(pending !== undefined && row\.view_count <= pending\) return;[\s\S]*?pendingViewUpdates\.current\.set\(row\.id, row\.view_count\)/);
  assert.match(source,/if \(drawerVisible\) scrollWork.release\(\)/);assert.match(source,/const showDrawer = useCallback\(\(\) => \{\s*scrollWork.release\(\)/);
});
test('timeline uses thumbnails, full-screen originals mount only when opened, and protected bytes remain memory-only',()=>{
  const photo=read('components/feed/PhotoWhisper.tsx');assert.match(photo,/<TimelineImage key=\{`retry-/);assert.match(photo,/\{viewerOpen \? <Modal visible/);assert.match(photo,/<LoadingImage key=\{`\$\{image\}:\$\{online\}`\} uri=\{image\} style=\{styles.viewerImage\}/);
  assert.match(photo,/showPhoto && protection.ready/);assert.match(photo,/uri=\{openUri!\}[^\n]*cachePolicy="memory"/);
  const route=readFileSync(root('app/api/feed/photo/route.ts'),'utf8');assert.match(route,/readImageBytes\(supabaseAdmin, post.image_path, post.author_id\)/);
});
