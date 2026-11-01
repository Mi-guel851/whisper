import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {loadStripped,loadStrippedSource} from '../whisper-native/tests/helpers/load-stripped.mjs';
const load=(path,names)=>loadStripped(new URL('../'+path,import.meta.url),{},names);
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const post=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
test('manual refresh promotes new and unseen roots, changes an unchanged top card, and never leaks replies',()=>{
 const {refreshedFeedRows}=load('shared/feedRefresh.ts',['refreshedFeedRows']);
 const rows=[{id:'a'},{id:'b'},{id:'c'},{id:'reply',parent_post_id:'a'}];
 assert.equal(refreshedFeedRows(rows,['a','b'])[0].id,'c');
 assert.equal(refreshedFeedRows(rows,['a','b','c'])[0].id,'b');
 const next=refreshedFeedRows(rows,['a','b'],[{id:'new'},{id:'a'},{id:'reply',parent_post_id:'a'}]);
 assert.equal(next[0].id,'new');assert.equal(next.filter(p=>p.id==='a').length,1);assert.equal(next.some(p=>p.parent_post_id),false);
});
test('pull refresh blocks end-reach synchronously and scrolls the new dataset to zero after layout',async()=>{
 const source=read('whisper-native/screens/feed/PublicFeedScreen.tsx');
 const start=source.indexOf('  const refreshFeed = useCallback('),end=source.indexOf('\n  /* Silent reconcile',start);
 let finish,loaded=0,scrolled=null;const state={refreshing:false,reset:false};
 const busy={current:false},pending={current:false};
 const globals={useCallback:fn=>fn,refreshingRef:busy,pendingRefreshScroll:pending,isOnline:()=>true,showToast:()=>{},setRefreshing:value=>state.refreshing=value,setResetRefreshPosition:value=>state.reset=value,postsRef:{current:[{id:'old',created_at:'2026-11-01T00:00:00Z'}]},FEED_PAGE_SIZE:30,query:{sort:'for_you'},fetchNewerPosts:async()=>[],
 load:args=>{assert.deepEqual(Array.from(args.refresh.previousTop),['old']);return new Promise(resolve=>finish=()=>{pending.current=true;resolve();});},loadingMoreRef:{current:false},hasMore:true,loading:false,posts:[{id:'old'}],setLoadingMore:()=>{},listRef:{current:{scrollToOffset:args=>scrolled=args.offset}}};
 const api=loadStrippedSource(source.slice(start,end),{},['refreshFeed'],globals);
 const request=api.refreshFeed();assert.equal(busy.current,true);assert.equal(state.refreshing,true);
 const moreStart=source.indexOf('        onEndReached={() => {');const moreEnd=source.indexOf('\n        }}',moreStart);
 const more=loadStrippedSource('const reach = () => {'+source.slice(moreStart+'        onEndReached={() => {'.length,moreEnd)+'};',{},['reach'],{...globals,load:async()=>{loaded++;}});
 more.reach();assert.equal(loaded,0);finish();await request;assert.equal(state.refreshing,false);assert.equal(pending.current,true);
 more.reach();assert.equal(loaded,0,'layout reset still blocks pagination');
 const layoutStart=source.indexOf('        onCommitLayoutEffect={() => {');const layoutEnd=source.indexOf('\n        }}',layoutStart);
 const layout=loadStrippedSource('const commit = () => {'+source.slice(layoutStart+'        onCommitLayoutEffect={() => {'.length,layoutEnd)+'};',{},['commit'],globals);
 layout.commit();assert.equal(scrolled,0);assert.equal(pending.current,false);assert.equal(state.reset,false);
});
test('phone display sizes use the available dp width, wide windows cap gracefully and larger fonts grow tiles',()=>{
 const {CONTENT_MAX_WIDTH,discoverLayout}=load('whisper-native/lib/layout.ts',['CONTENT_MAX_WIDTH','discoverLayout']);
 for(const width of [280,320,360,390,412,480,540,600,720,1024]){
  const size=discoverLayout(width,1);assert.equal(size.frameWidth,Math.min(width,CONTENT_MAX_WIDTH));assert.ok(size.tileWidth<=size.frameWidth-32);assert.ok(size.personWidth>=150);
 }
 assert.ok(discoverLayout(600).frameWidth>390);assert.equal(discoverLayout(360,2).tileHeight,236);
 const dock=read('whisper-native/app/(tabs)/_layout.tsx');assert.doesNotMatch(dock,/Platform.OS !== "android" && <GlassSurface/);assert.match(dock,/blurTarget=\{activeScreenTarget\}/);
 const discover=read('whisper-native/app/(tabs)/discover.tsx');assert.doesNotMatch(discover,/allowFontScaling=\{false\}|PAGE_FRAME = 390/);
});
test('overlapping screens and quick remounts reuse one exposure nonce; a later visit or another account has a new one',async()=>{
 const {createImpressionQueue}=load('shared/feedImpressions.ts',['createImpressionQueue']);let now=0,seq=0;const calls=[];
 const make=scope=>createImpressionQueue({scope,now:()=>now,id:()=>post(++seq),canSend:()=>true,setTimer:()=>1,clearTimer:()=>{},onCounts:()=>{},send:async events=>{calls.push(events);return{accepted:events.map(e=>e.eventId),counts:[]};}});
 const home=make('member'),feed=make('member');home.observe([post(90)]);now=500;await home.flush();home.pause();feed.observe([post(90)]);now=3000;await feed.flush();
 assert.equal(calls[0][0].eventId,calls[1][0].eventId);
 feed.pause();const detail=make('member');detail.observe([post(90)]);now=6000;await detail.flush();assert.equal(calls[0][0].eventId,calls[2][0].eventId);
 const other=make('another-account');other.observe([post(90)]);now=6500;await other.flush();assert.notEqual(calls[0][0].eventId,calls[3][0].eventId);
 detail.pause();now=40000;detail.resume();detail.observe([post(90)]);now=40500;await detail.flush();assert.notEqual(calls[0][0].eventId,calls[4][0].eventId);
 for(const queue of [home,feed,detail,other])queue.dispose();
});
