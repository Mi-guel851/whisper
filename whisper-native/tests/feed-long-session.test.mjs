import test from 'node:test';
import assert from 'node:assert/strict';
import { appendRootWindow } from '../../shared/feedWindow.ts';
import { reuseArray } from '../lib/stableCollections.ts';
import { readFileSync } from 'node:fs';
test('60000 forward rows remain pageable while the root window stays bounded', () => {
 let rows = [], cursor = 0;
 for (let page = 0; page < 2000; page++) {
  const incoming = Array.from({length:30},(_,i)=>({id:String(cursor+i),parent_post_id:null}));
  const next = appendRootWindow(rows,incoming,{limit:1000});
  assert.equal(next.added.length,30);assert.ok(next.rows.length<=1000);
  rows=next.rows;cursor+=incoming.length;
 }
 assert.equal(cursor,60000);assert.equal(rows.length,1000);
 assert.equal(rows[0].id,'59000');assert.equal(rows.at(-1).id,'59999');
});
test('counter-only updates preserve entrance identities; changed first-page identities invalidate them',()=>{
 const first=['a','b','c'];assert.equal(reuseArray(first,['a','b','c']),first);
 assert.notEqual(reuseArray(first,['z','b','c']),first);
 const source=readFileSync(new URL('../screens/feed/PublicFeedScreen.tsx',import.meta.url),'utf8');
 assert.match(source,/firstEntranceIds=\{firstEntranceIds\}/);
 assert.doesNotMatch(source,/firstEntranceIds=\{rankedPosts\.slice/);
 /* Phase 3: persistence is the single history write, idle-scheduled —
    the dual first-page snapshotWork writes are gone. */
 assert.doesNotMatch(source,/snapshotWork/);
 assert.match(source,/work = scheduleUiWork\(\(\) => \{ if \(historyAt !== null\) writeFeedHistory\(feedCacheKey, historyOwner, historyRows, historyAt\); \}\);/);
 assert.match(source,/if \(reset && \(postsRef\.current\.length === 0 \|\| postsQueryRef\.current !== feedCacheKey\)\)/);
});
test('search continues beyond its retained window and exposes recoverable paging errors',()=>{
 const source=readFileSync(new URL('../app/feed-search.tsx',import.meta.url),'utf8');
 assert.match(source,/slice\(-MAX_SEARCH_ROWS\)/);assert.match(source,/setHasMore\(page\.hasMore\)/);
 assert.doesNotMatch(source,/page\.hasMore && next\.length < MAX_SEARCH_ROWS/);
 assert.match(source,/!errorText && status === "ready"/);
 assert.match(source,/peoplePageError/);
 assert.match(source,/\[peopleQueryKey\]/);
});
test('reported physical RAM controls resource budgets without limiting server paging',async()=>{
 const {loadStripped}=await import('./helpers/load-stripped.mjs');
 const api=loadStripped(new URL('../lib/feedPerformance.ts',import.meta.url),{'expo-device':{totalMemory:3*1024**3}},['feedBudget','FEED_BUDGET']);
 assert.equal(api.FEED_BUDGET.rows,600);assert.equal(api.feedBudget(4*1024**3).rows,800);
 assert.equal(api.feedBudget(8*1024**3).rows,1000);assert.equal(api.feedBudget(null).rows,800);
 assert.ok(api.feedBudget(3*1024**3).prefetch<api.feedBudget(8*1024**3).prefetch);
});
