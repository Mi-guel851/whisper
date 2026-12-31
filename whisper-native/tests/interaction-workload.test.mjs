import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStripped, loadStrippedSource } from './helpers/load-stripped.mjs';
const url=n=>new URL(`../lib/${n}.ts`,import.meta.url);
const read=p=>readFileSync(new URL(`../${p}`,import.meta.url),'utf8');
const tick=async()=>{for(let i=0;i<25;i++)await Promise.resolve()};
const NOW=Date.parse('2026-10-31T12:00:00Z');
test('a 10000-row deal reuses scores/order for counter updates and scores only an appended page',()=>{
  let parses=0;const rank=loadStripped(url('feedRank'),{},['createFeedRanker','rankFeed'],{Date:class extends Date{static now(){return NOW}static parse(s){parses++;return Date.parse(s)}}});
  const rows=Array.from({length:10000},(_,i)=>({id:`p-${i}`,created_at:new Date(NOW-i*60000).toISOString(),view_count:0}));
  const deal=rank.createFeedRanker();const first=deal(rows,7);assert.equal(parses,10000);
  const updates=rows.map((p,i)=>i%5===0?{...p,view_count:20}:p);parses=0;const second=deal(updates,7,NOW+600000);
  assert.equal(parses,0);assert.equal(first.map(p=>p.id).join(','),second.map(p=>p.id).join(','));assert.equal(second.find(p=>p.id==='p-0').view_count,20);
  parses=0;const next=deal([...updates,...Array.from({length:30},(_,i)=>({id:`older-${i}`,created_at:new Date(NOW-200000000-i).toISOString()}))],7);
  assert.equal(parses,30);assert.equal(next.length,10030);
  const kept=next.filter(p=>!p.id.startsWith('older-')).map(p=>p.id);assert.equal(kept.join(','),second.map(p=>p.id).join(','));
});
test('membership removal, edited timestamps and a new seed reconcile without retaining stale rows',()=>{
  const rank=loadStripped(url('feedRank'),{},['createFeedRanker','rankFeed','recencyScore']);const rows=Array.from({length:1000},(_,i)=>({id:`p${i}`,created_at:new Date(NOW-i*60000).toISOString()}));
  const deal=rank.createFeedRanker();assert.equal(deal(rows,9,NOW).map(p=>p.id).join(','),rank.rankFeed(rows,9,NOW).map(p=>p.id).join(','));
  const edited={...rows[0],created_at:new Date(NOW-100000000).toISOString()};const next=deal([edited,...rows.slice(2,80)],9,NOW);assert.equal(next.length,79);assert.equal(next.some(p=>p.id===rows[1].id),false);assert.equal(next.find(p=>p.id===rows[0].id),edited);
  assert.equal(deal(rows,10,NOW).map(p=>p.id).join(','),rank.rankFeed(rows,10,NOW).map(p=>p.id).join(','));assert.equal(rank.recencyScore('corrupt',NOW),.2);
});
function discoverHarness(){
  const source=read('app/(tabs)/discover.tsx');const start=source.indexOf('  useFocusEffect(');const end=source.indexOf('\n  const addPerson',start);
  let focus,reconnect,online=true;const tasks=new Set(),calls={trends:0,people:0,friends:0},writes=[];
  const refreshedAt={current:{owner:'me',trends:0,people:0,friends:0}},loadedOnce={current:false};
  const globals={useFocusEffect:fn=>focus=fn,useCallback:fn=>fn,onReconnect:cb=>{reconnect=cb;return()=>{reconnect=undefined}},userId:'me',refreshedAt,loadedOnce,isOnline:()=>online,
    cacheKey:(...parts)=>parts.join(':'),writeCache:async()=>{},SWR_TTL:{volatile:10_000,list:20_000,page:30_000,slow:60_000,static:300_000},
    scheduleUiWork:fn=>{tasks.add(fn);return{cancel:()=>tasks.delete(fn)}},
    fetchFeedPage:async()=>{calls.trends++;return{rows:[{id:'t'}]}},rankTopics:()=>['ranked'],FEED_TOPICS:[],TREND_SAMPLE:60,TREND_ROWS:5,
    findMatchCandidates:async()=>{calls.people++;return{candidates:[{profile_id:'peer'}],error:null}},RAIL_COUNT:8,
    fetchFriendRows:async()=>{calls.friends++;return[{friend_id:'peer'}]},friendsRef:{current:[]},countOnline:()=>1,
    presenceManager:{currentIds:()=>[],connect:()=>Promise.resolve(),subscribe:()=>()=>{},subscribeInterest:()=>()=>{}},
    supabase:{rpc:async()=>({data:[{candidate_id:'peer',mutual_count:1}],error:null})},
    setTrends:x=>writes.push(['trends',x]),setTrendSample:()=>{},setRailLoading:()=>{},setRailError:()=>{},setPeople:x=>writes.push(['people',x]),setMutuals:()=>{},setOnlineFriends:()=>{},
  };
  loadStrippedSource(source.slice(start,end),{},[],globals);
  return{focus:()=>focus(),calls,writes,tasks,offline:()=>online=false,reconnect(){online=true;reconnect?.()},flush(){for(const fn of [...tasks]){tasks.delete(fn);fn()}}};
}
test('Discover defers its reads, cancels on an interrupted return, and reuses a fresh rail on a second return',async()=>{
  /* Discover reads PEOPLE now, not a sampled feed page: the counted trends rail
     is gone from Explore, so the only focus-time reads are the suggestion rail
     and the friends roster. */
  const h=discoverHarness();let stop=h.focus();assert.equal(h.calls.people,0);stop();h.flush();await tick();assert.equal(h.calls.people,0);
  stop=h.focus();h.flush();await tick();assert.equal(h.calls.people,1);assert.equal(h.calls.friends,1);stop();
  stop=h.focus();h.flush();await tick();assert.equal(h.calls.people,1);assert.equal(h.calls.friends,1);stop();
  assert.equal(h.calls.trends,0,'no feed page is sampled for the rail');
});
test('returning offline preserves Discover content without starting requests',async()=>{
  const h=discoverHarness();h.offline();const stop=h.focus();h.flush();await tick();assert.equal(h.calls.trends+h.calls.people+h.calls.friends,0);assert.equal(h.writes.length,0);stop();
});
test('notification segments retain separate measured lists and tab-only switches reuse memoized elements',()=>{
  const source=read('app/(tabs)/notifications.tsx');assert.match(source,/<ActivityPane active=\{tab === "whispers"\}[^>]*>\{whispersPane\}/);assert.match(source,/<ActivityPane active=\{tab === "alerts"\}[^>]*>\{alertsPane\}/);
  const whispers=source.slice(source.indexOf('  const whispersPane = useMemo'),source.indexOf('  const alertsPane = useMemo'));
  const alerts=source.slice(source.indexOf('  const alertsPane = useMemo'),source.indexOf('\n\n  return (',source.indexOf('  const alertsPane = useMemo')));
  /* Both panes recycle: a headline list and an activity history are separate
     measured lists, each with its own pool. FlashList has no window size, so
     the old `windowSize={9}` marker is a negative assertion now. */
  for(const pane of [whispers,alerts]){assert.match(pane,/<FlashList/);assert.doesNotMatch(pane,/\btab\b/);assert.doesNotMatch(pane,/windowSize=/)}
  assert.doesNotMatch(source,/enteredIds|FadeInDown|<BlurView/);
  assert.match(source,/const wasDirty = focusGateRef\.current\.setFocused\(true\)/);
  assert.match(source,/return \(\) => \{ task\.cancel\(\); focusGateRef\.current\.setFocused\(false\); \}/);
  const pane=read('components/ActivityPane.tsx');assert.match(pane,/pointerEvents=\{active \? "auto" : "none"\}/);assert.match(pane,/accessibilityElementsHidden=\{!active\}/);assert.doesNotMatch(pane,/display:|height: 0/);
});
test('drawer per-frame drag work stays on UI and content never skeletons over a cached card',()=>{
  const source=read('components/feed/FeedDrawer.tsx');const update=source.slice(source.indexOf('    .onUpdate(event'),source.indexOf('    .onEnd(event'));
  assert.doesNotMatch(update,/runOnJS|set[A-Z]|requestAnimationFrame|\.35/);assert.match(update,/dragStart.value \+ event.translationX/);
  assert.match(source,/animateDrawer\(!dismiss, panelWidth, reducedMotion, event.velocityX\)/);assert.match(source,/if \(!success\) cancelDrawerDrag\(/);
  assert.match(source,/const cardLoading = false/);assert.match(source,/active=\{settledOpen\}/);assert.match(source,/motionPhase !== "closed"/);assert.doesNotMatch(source,/requestAnimationFrame|DRAWER_EXIT_MS \+ 80/);
});
test('feed maintenance waits for navigation and the metadata cap also covers live prepends',()=>{
  const source=read('screens/feed/PublicFeedScreen.tsx');assert.match(source,/appendRootWindow\(postsRef.current, rows, \{ reset, prepend, limit: MAX_FEED_POSTS \}\)/);assert.match(source,/work = scheduleUiWork\(\(\) => \{ if \(historyAt/);
  assert.match(source,/useFocusEffect\(useCallback\(\(\) => \(\) => scrollWork.release\(\)/);assert.doesNotMatch(source,/ExpoImage.clearMemoryCache\(/);
  assert.match(source,/entering=\{false\}/);
  /* No unfiltered global view-count channel: every post UPDATE anywhere must
     not wake every phone with the feed open (2026-12-30 scalability fix). */
  assert.doesNotMatch(source,/feed-views/);
  assert.match(read("app/public-feed.tsx"), /Platform\.OS === "android" \? FAST_ANDROID_PUSH_TRANSITION : PUBLIC_FEED_TRANSITION/);
  assert.match(read("lib/transitions.ts"), /PUBLIC_FEED_TRANSITION = \{ \.\.\.PUSH_TRANSITION, fullScreenGestureEnabled: false/);
});

test('Discover retries after reconnect while focused and removes the listener on blur',async()=>{
  const h=discoverHarness();h.offline();const stop=h.focus();h.flush();await tick();assert.equal(h.calls.people,0);
  h.reconnect();h.flush();await tick();assert.equal(h.calls.people,1);stop();h.reconnect();h.flush();await tick();assert.equal(h.calls.people,1);
});

test('view-count-only updates reuse the history snapshot; content, expiry and viewer choices invalidate it',()=>{
  const api=loadStripped(url('feedOfflineStore'),{'./storage':{},'./feedRows':{}},['sameFeedHistoryRows']);
  const original=[{id:'p',body:'hello',expires_at:'later',viewer_liked:false,view_count:1}];
  assert.equal(api.sameFeedHistoryRows(original,[{...original[0],view_count:500}]),true);
  for(const update of [{body:'edited'},{expires_at:'earlier'},{viewer_liked:true},{id:'another'}]) assert.equal(api.sameFeedHistoryRows(original,[{...original[0],...update}]),false);
  const source=read('screens/feed/PublicFeedScreen.tsx');
  assert.match(source,/if \(!sameFeedHistoryRows\(historySnapshot.current, head\)\) historySnapshot.current = head/);
  assert.match(source,/historyOwner, historyRows, postsQueryKey/);
});

test('drawer navigation fires in parallel with the exit, once per open cycle',()=>{
  /* Phase 2: the destination no longer queues behind the exit spring.
     It fires in the same turn as the close, exactly once per open — a
     double-tap inside the closing frame cannot double-push, and the
     next open may navigate again. */
  const source=read('components/feed/FeedDrawer.tsx');const start=source.indexOf('  const navigatedCycle =');const end=source.indexOf('  }, [requestClose]);',start)+'  }, [requestClose]);'.length;
  const state={visible:true,openCount:1};let navigations=0,closes=0;
  const api=loadStrippedSource(source.slice(start,end),{},['closeAndRun'],{useCallback:fn=>fn,useRef:v=>({current:v}),getFeedDrawerState:()=>state,requestClose:()=>{closes++;state.visible=false}});
  api.closeAndRun(()=>navigations++);
  assert.equal(navigations,1,'push starts with the exit, not after it');
  assert.equal(closes,1);
  state.visible=true;api.closeAndRun(()=>navigations++);
  assert.equal(navigations,1,'same open cycle cannot navigate twice');
  state.openCount++;state.visible=true;api.closeAndRun(()=>navigations++);
  assert.equal(navigations,2,'the next open navigates again');
  state.visible=false;api.closeAndRun(()=>navigations++);
  assert.equal(navigations,2,'a closed drawer navigates nowhere');
});
