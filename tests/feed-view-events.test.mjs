import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadStripped } from '../whisper-native/tests/helpers/load-stripped.mjs';
const url = new URL('../shared/feedImpressions.ts', import.meta.url);
const names = ['createImpressionQueue','parseImpressionReceipt','publishViewCounts','subscribeViewCount','readViewCount','impressionEventId'];
const shared = () => loadStripped(url, {}, names);
const post = i => `00000000-0000-4000-8000-${String(i).padStart(12,'0')}`;
const settle = async () => { for(let i=0;i<12;i++) await Promise.resolve(); };
function harness({online=true,send}={}) {
  const api=shared(); let now=0, seq=0, nextTimer=0; const timers=new Map(), calls=[], counts=[];
  const queue=api.createImpressionQueue({now:()=>now,id:()=>post(++seq),canSend:()=>online,
    setTimer:(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,at:now+ms});return id;},clearTimer:id=>timers.delete(id),
    send:async events=>{calls.push(structuredClone(events));return send ? send(events) : {accepted:events.map(e=>e.eventId),counts:[{post_id:events[0].postId,view_count:calls.length}]};},
    onCounts:rows=>counts.push(...rows)});
  return {queue,calls,counts,timers,online:value=>{online=value;},advance:async ms=>{
    const end=now+ms;for(let steps=0;steps<5000;steps++){
      const entry=[...timers.entries()].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
      if(!entry)break;const [id,timer]=entry;timers.delete(id);now=timer.at;timer.fn();await settle();
      if(steps===4999)throw Error('timer spin');
    }now=end;await settle();
  }};
}
test('500ms visible exposure, no offscreen prefetch, no stationary repeat, and feed re-entry never multi-counts',async()=>{
  const h=harness();h.queue.observe([post(50),'pending-local']);await h.advance(499);assert.equal(h.calls.length,0);
  await h.advance(1);assert.equal(h.calls.length,1);assert.equal(h.calls[0].length,1);
  await h.advance(60000);assert.equal(h.calls.length,1);h.queue.observe([]);h.queue.observe([post(50)]);
  await h.advance(500);assert.equal(h.calls.length,1,'re-entering the feed must not re-record the same post');h.queue.dispose();
});
test('fast scrolling and time in background do not create views',async()=>{
  const h=harness();h.queue.observe([post(1)]);await h.advance(300);h.queue.observe([]);await h.advance(1000);assert.equal(h.calls.length,0);
  h.queue.observe([post(1)]);await h.advance(300);h.queue.pause();await h.advance(10000);h.queue.resume();h.queue.observe([post(1)]);await h.advance(499);assert.equal(h.calls.length,0);await h.advance(1);assert.equal(h.calls.length,1);h.queue.dispose();
});
test('newly visible cards qualify on their own deadline',async()=>{
  const h=harness();h.queue.observe([post(1)]);await h.advance(300);h.queue.observe([post(1),post(2)]);
  await h.advance(200);assert.equal(h.calls.length,1);await h.advance(300);assert.equal(h.calls.length,2);assert.equal(h.calls[1][0].postId,post(2));h.queue.dispose();
});
test('offline retry retains event IDs; reconnect flushes without another scroll',async()=>{
  const h=harness({online:false});h.queue.observe([post(1)]);await h.advance(2000);assert.equal(h.calls.length,0);assert.equal(h.queue.pendingCount(),1);
  h.online(true);h.queue.resume();await h.advance(1);assert.equal(h.calls.length,1);assert.equal(h.queue.pendingCount(),0);h.queue.dispose();
});
test('lost or partial acknowledgements retry identical nonces and accepted events are removed',async()=>{
  let attempts=0;const h=harness({send:events=>({accepted:++attempts===1?[events[0].eventId]:events.map(e=>e.eventId),counts:[]})});
  h.queue.observe([post(1),post(2)]);await h.advance(500);assert.equal(h.queue.pendingCount(),1);await h.advance(5000);
  assert.equal(h.calls[1][0].eventId,h.calls[0][1].eventId);assert.equal(h.queue.pendingCount(),0);h.queue.dispose();
});
test('malformed receipts cannot silently acknowledge lost events',()=>{
  const api=shared(),events=[{postId:post(1),eventId:post(2)}];
  for(const raw of [{},{counts:[]},null,{accepted:true,counts:[]}])assert.equal(api.parseImpressionReceipt(raw,events).accepted.length,0);
  const r=api.parseImpressionReceipt({accepted:[post(2),post(3)],counts:[{post_id:post(1),view_count:7},{post_id:post(9),view_count:99},{post_id:post(1),view_count:-1}]},events);
  assert.equal(r.accepted.length,1);assert.equal(r.counts.length,1);assert.equal(r.counts[0].view_count,7);
});
test('offline pending buffer stays bounded and is batched',async()=>{
  const h=harness({online:false});for(let i=1;i<=1100;i++){h.queue.observe([post(i)]);await h.advance(500);}assert.equal(h.queue.pendingCount(),1000);
  h.online(true);h.queue.resume();await h.advance(100);assert.ok(h.calls.length>0);assert.ok(h.calls.every(batch=>batch.length<=50));h.queue.dispose();
});
test('count store only wakes the affected post, keeps active subscriptions and evicts old unmounted posts',()=>{
  const api=shared();let changes=0;const off=api.subscribeViewCount(post(1),()=>changes++);
  api.publishViewCounts([{post_id:post(2),view_count:5},{post_id:post(1),view_count:6}]);assert.equal(changes,1);
  api.publishViewCounts([{post_id:post(1),view_count:6}]);assert.equal(changes,1);
  for(let i=3;i<1800;i++)api.publishViewCounts([{post_id:post(i),view_count:1}]);
  assert.equal(api.readViewCount(post(1)),6);assert.equal(api.readViewCount(post(2)),undefined);off();
});
