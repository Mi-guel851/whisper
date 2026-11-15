import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStripped } from './helpers/load-stripped.mjs';
import { createSingleFlight } from '../lib/singleFlight.ts';
const url=n=>new URL(`../lib/${n}.ts`,import.meta.url);
// The schema marker is read from the source so a cache-version bump (which
// deliberately wipes old snapshots) does not silently break this harness.
// v3 moved past v2's per-conversation "peer-name" entry, which cached a
// peer's REVEALED display name; chat anonymity is now global.
const schemaVersion=readFileSync(new URL('../lib/offlineCache.ts',import.meta.url),'utf8')
  .match(/const VERSION = (\d+);/)?.[1];
assert.ok(schemaVersion,'offlineCache declares a cache schema VERSION');
function harness(){
  const disk=new Map([['whisper-cache-schema',schemaVersion]]);let hold=null,finish;
  const asyncStorage={getItem:async key=>{const value=disk.get(key)??null;if(key===hold)return new Promise(resolve=>finish=()=>resolve(value));return value},setItem:async(k,v)=>disk.set(k,v),removeItem:async k=>disk.delete(k),getAllKeys:async()=>[...disk.keys()]};
  const storage=loadStripped(url('storage'),{'@react-native-async-storage/async-storage':asyncStorage},['kvGet','kvGetAsync','kvSet','kvSetAsync','kvDelete','kvDeleteAsync','kvKeys','kvKeysAsync'],{require(){throw Error('no native bridge')}});
  /* Per-account SQLite snapshots are a second, native-only tier: with no owner
     resolved and no native bridge, the merged cache is exactly the storage
     fallback these tests exercise. */
  const snapshots={privateSnapshotOwner:()=>null,readPrivateSnapshot:async()=>null,writePrivateSnapshot:async()=>{},deletePrivateSnapshot:async()=>{},dropPrivateSnapshotPrefix:async()=>{},archiveWhispers:async()=>{}};
  const cache=loadStripped(url('offlineCache'),{'./storage':storage,'react':{},'./cacheIds':{guardJsonSafety:()=>undefined},'./net':{},'./errors':{},'./singleFlight':{createSingleFlight},'./uiWork':{scheduleUiWork:work=>{work();return{cancel(){}}}},'./privateSnapshotStore':snapshots,'./readDeadline':{withReadDeadline:(load)=>load()}},['readCache','writeCache','dropCache','peekCacheSync','memory','inflight']);
  return {disk,storage,cache,hold:key=>hold=key,finish:()=>finish()};
}
const tick=async()=>{for(let i=0;i<15;i++)await Promise.resolve()};
// Entry envelopes carry the same version as the cache schema, so a bump
// (which deliberately wipes old snapshots) invalidates them together.
const envelope=value=>JSON.stringify({v:Number(schemaVersion),at:100,data:value});
test('merged cache hydrates persisted fallback data on a fresh process and retains the memory bound',async()=>{
  const h=harness();h.disk.set('whisper-cache:cold',envelope('offline'));assert.equal((await h.cache.readCache('cold')).data,'offline');assert.equal(h.cache.peekCacheSync('cold').data,'offline');
  for(let i=0;i<1000;i++)await h.cache.writeCache(`entry-${i}`,{body:'x'.repeat(1024)});
  assert.ok(h.cache.memory.size<=96);assert.equal(h.cache.inflight.size,0);assert.equal(h.disk.has('whisper-cache:entry-999'),true);
});
test('deleting during an async read cannot resurrect a removed fallback entry',async()=>{
  const h=harness();await h.cache.readCache('init');h.disk.set('whisper-cache:old',envelope('secret'));h.hold('whisper-cache:old');
  const reading=h.cache.readCache('old');await tick();await h.cache.dropCache('old');h.finish();assert.equal(await reading,null);
  assert.equal(h.storage.kvGet('whisper-cache:old'),null);assert.equal(h.cache.peekCacheSync('old'),null);assert.equal(h.cache.inflight.size,0);
});
test('a late hydration cannot roll back a newer cache write',async()=>{
  const h=harness();await h.cache.readCache('init');h.disk.set('whisper-cache:item',envelope('old'));h.hold('whisper-cache:item');
  const reading=h.cache.readCache('item');await tick();await h.cache.writeCache('item','fresh');h.finish();assert.equal((await reading).data,'fresh');
  assert.equal(h.cache.peekCacheSync('item').data,'fresh');assert.equal(JSON.parse(h.disk.get('whisper-cache:item')).data,'fresh');
});
