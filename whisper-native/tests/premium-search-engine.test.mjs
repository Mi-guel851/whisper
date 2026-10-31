import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStripped } from './helpers/load-stripped.mjs';
import * as filters from '../lib/feedSearchFilters.ts';
const url = name => new URL(`../lib/${name}.ts`, import.meta.url);
const core = loadStripped(url('premiumSearchCore'), { './feedSearchFilters': filters }, ['parsePremiumSearch','searchHighlightParts','explicitSearchHandle','clearPremiumFilter']);
test('phrases, exclusions and date aliases preserve separate server constraints', () => {
  const p=core.parsePremiumSearch('coffee "late night" -spam -"bad news" after:2026-10-01 before:2026-10-31 from:@Mystery filter:photos');
  // Queries are capped at 100 characters, so test filters separately from the long phrase input.
  const f=core.parsePremiumSearch('from:@Mystery filter:photos after:2026-10-01 before:2026-10-31');
  assert.equal(p.text,'coffee late night'); assert.equal(p.phrases.join(','),'late night'); assert.equal(p.excluded.join(','),'spam,bad news');
  assert.equal(f.author,'Mystery'); assert.equal(f.hasImage,true); assert.equal(f.since,'2026-10-01T00:00:00.000Z'); assert.equal(f.until,'2026-10-31T00:00:00.000Z');
  assert.equal(core.clearPremiumFilter('hello before:2026-10-31','until'),'hello');
  assert.ok(core.parsePremiumSearch('before:2026-02-31').invalid.length);
});
test('highlighting is literal and does not treat a query as a regular expression or HTML', () => {
  const parts=core.searchHighlightParts('A [x] a+b <b>hey</b>',['[x]','a+b','<b>']);
  assert.equal(parts.filter(p=>p.match).map(p=>p.text).join('|'),'[x]|a+b|<b>');
  assert.equal(parts.map(p=>p.text).join(''),'A [x] a+b <b>hey</b>');
});
test('people handles require an explicit handle or shared URL, including valid dotted handles', () => {
  assert.equal(core.explicitSearchHandle('Jane Smith'),null);
  assert.equal(core.explicitSearchHandle('alice'),null);
  assert.equal(core.explicitSearchHandle('@Alice.Blue'),'alice.blue');
  assert.equal(core.explicitSearchHandle('https://whisper.app/u/alice.blue'),'alice.blue');
});
function apiHarness() {
  let answer={data:{rows:[{id:'p'}],cursor:{id:'p'},has_more:true},error:null}; const calls=[]; let fallback=0;
  const api=loadStripped(url('premiumSearch'), {
    './supabase':{supabase:{rpc:(name,args)=>{calls.push([name,args]);return {then:r=>Promise.resolve(answer).then(r),abortSignal:()=>Promise.resolve(answer)};}}},
    './feed':{fetchFeedPage:async()=>{fallback++;return {rows:[],mode:'rpc',hasMore:false}}},
    './feedRows':{renderableFeedRows:rows=>Array.isArray(rows)?rows:[]}, './peopleSearch':{searchPeople:async()=>[]}, './premiumSearchCore':core,
  },['searchPosts','searchPeoplePage','peekSearchPage','searchCacheKey'],{AbortController});
  return {api,calls,answer:value=>answer=value,fallback:()=>fallback};
}
const options={query:'coffee',sort:'trending',topic:null,media:false,owner:'a'};
test('cursor, filters and chronology reach the indexed RPC; cache is scoped by account',async()=>{
  const h=apiHarness();const page=await h.api.searchPosts({...options,query:'coffee filter:photos',sort:'new',cursor:{score:0,id:'last'}});
  assert.equal(page.indexed,true);assert.equal(h.calls[0][1].p_sort,'latest');assert.equal(h.calls[0][1].p_filters.has_image,true);assert.equal(h.calls[0][1].p_cursor.id,'last');
  await h.api.searchPosts(options);assert.ok(h.api.peekSearchPage(h.api.searchCacheKey('a','coffee','trending',null,false)));
  assert.equal(h.api.peekSearchPage(h.api.searchCacheKey('b','coffee','trending',null,false)),null);
});
test('only missing-schema errors use legacy matching; cancellation and service failures do not',async()=>{
  const h=apiHarness();h.answer({error:{code:'PGRST202'},data:null});await h.api.searchPosts(options);assert.equal(h.fallback(),1);
  h.answer({error:{code:'42501'},data:null});await assert.rejects(h.api.searchPosts(options));assert.equal(h.fallback(),1);
  const c=new AbortController();c.abort();await assert.rejects(h.api.searchPosts({...options,signal:c.signal}),/cancelled/);
});
test('a query cancelled while awaiting the server cannot publish or cache its late answer',async()=>{
  const h=apiHarness(),c=new AbortController();let finish;h.answer(new Promise(resolve=>finish=resolve));
  const pending=h.api.searchPosts({...options,signal:c.signal});c.abort();finish({data:{rows:[{id:'late'}]},error:null});
  await assert.rejects(pending,/cancelled/);assert.equal(h.api.peekSearchPage(h.api.searchCacheKey('a','coffee','trending',null,false)),null);
});
test('warm results have both row-count and byte limits',async()=>{
  const h=apiHarness();await h.api.searchPosts(options);
  for(let i=0;i<7;i++)await h.api.searchPosts({...options,query:`query${i}`});
  assert.equal(h.api.peekSearchPage(h.api.searchCacheKey('a','coffee','trending',null,false)),null);
  h.answer({data:{rows:[{id:'huge',body:'x'.repeat(1100000)}]},error:null});await h.api.searchPosts({...options,query:'huge'});
  assert.equal(h.api.peekSearchPage(h.api.searchCacheKey('a','huge','trending',null,false)),null);
});
test('SQL binds cursors, indexes public content and returns an anonymous identity allowlist',()=>{
  const sql=readFileSync(new URL('../../supabase/migrations/202610310004_indexed_native_search.sql',import.meta.url),'utf8');
  assert.match(sql,/using gin\(search_document\)/);assert.match(sql,/v_binding.*md5/);assert.match(sql,/ordering_score,r.created_at,r.id/);
  assert.match(sql,/public\.blocked_users/);assert.match(sql,/public_feed_reports/);assert.match(sql,/length\(v_query\)>=3/);
  const people=sql.slice(sql.indexOf("jsonb_agg(jsonb_build_object('id',p.id,'name',p.anon_name"));
  assert.doesNotMatch(people,/'username'|'display_name'|'avatar_url'/);
});
