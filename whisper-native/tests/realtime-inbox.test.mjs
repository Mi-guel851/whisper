import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStripped } from './helpers/load-stripped.mjs';
const url=n=>new URL(`../lib/${n}.ts`,import.meta.url);
const tick=async()=>{for(let i=0;i<20;i++)await Promise.resolve()};
function clock(){let now=10000,id=0;const tasks=new Map();return {get now(){return now},setTimeout:(fn,ms)=>{tasks.set(++id,{fn,at:now+ms});return id},clearTimeout:id=>tasks.delete(id),advance(ms){const until=now+ms;for(;;){const first=[...tasks].filter(([,t])=>t.at<=until).sort((a,b)=>a[1].at-b[1].at)[0];if(!first)break;now=first[1].at;tasks.delete(first[0]);first[1].fn();}now=until},size:()=>tasks.size};}
const reducer=loadStripped(url('inboxLiveCore'),{},['applyInboxEvent','reconcileInboxRows','reconcileInboxRefresh']);
const msg=(id,created_at,sender_id='peer')=>({id,created_at,sender_id,conversation_id:'c',content:id});
const insert=row=>({eventType:'INSERT',new:row,old:{}});
const snapshot=()=>({rows:[{id:'c',last_message_at:'2026-10-31T10:00:00Z'}],previews:{c:msg('newest','2026-10-31T10:00:00Z')},unread:{c:1}});
test('late inserts update unread without rolling back the latest preview; own sends and open chats stay read',()=>{
  const initial=snapshot();const late=reducer.applyInboxEvent(initial,insert(msg('older','2026-10-31T09:00:00Z')),'me',null).snapshot;
  assert.equal(late.previews.c.id,'newest');assert.equal(late.unread.c,2);
  assert.equal(reducer.applyInboxEvent(initial,insert(msg('own','2026-10-31T11:00:00Z','me')),'me',null).snapshot.unread.c,1);
  assert.equal(reducer.applyInboxEvent(initial,insert(msg('next','2026-10-31T11:00:00Z')),'me','c').snapshot.unread.c,0);
  assert.equal(reducer.applyInboxEvent(initial,insert(initial.previews.c),'me',null).changed,false);
});
test('preview updates are idempotent; deleting the latest message requests a replacement',()=>{
  const initial=snapshot();const changed=reducer.applyInboxEvent(initial,{eventType:'UPDATE',new:{...initial.previews.c,read_at:'now'},old:{}},'me',null);
  assert.equal(changed.snapshot.previews.c.read_at,'now');
  const deleted=reducer.applyInboxEvent(initial,{eventType:'DELETE',new:{},old:{id:'newest'}},'me',null);
  assert.equal(deleted.reload,true);assert.equal(deleted.snapshot.previews.c,undefined);
  assert.equal(reducer.applyInboxEvent(initial,insert({...msg('unknown','now'),conversation_id:'missing'}),'me',null).reload,true);
});
function busHarness(){
  const c=clock(),channels=[],removals=[],reconnect=[],foreground=[];let hold=false;
  const supabase={channel:topic=>{const handlers=[];const channel={topic,state:'joining',on(type,filter,fn){handlers.push({type,filter,fn});return this},subscribe(fn){this.ready=fn;return this},emit(type,event,payload){for(const h of handlers)if(h.type===type&&(h.filter.event===event||h.filter.event==='*'))h.fn(payload)}};channels.push(channel);return channel},removeChannel:channel=>{removals.push(channel);if(!hold)return Promise.resolve('ok');return new Promise(resolve=>{channel.finishRemoval=resolve})}};
  const api=loadStripped(url('inboxLive'),{'./supabase':{supabase},'./net':{isOnline:()=>true},'./resumeCoordinator':{registerResumeTask:(_key,fn)=>{foreground.push(fn);reconnect.push(fn);return()=>{}}}},['subscribeInboxLive','publishCommittedMessage'],{...c,Date:class extends Date{static now(){return c.now}}});
  return {c,api,channels,removals,resume:()=>foreground.forEach(fn=>fn()),reconnect:()=>reconnect.forEach(fn=>fn()),hold:()=>hold=true};
}
test('private broadcast, WAL and local acknowledged echoes reconcile only once',()=>{
  const h=busHarness(),received=[];const stop=h.api.subscribeInboxLive('me',e=>received.push(e));
  assert.equal(h.channels.length,1,'WAL fallback is not subscribed while the private topic may still join');h.c.advance(5000);assert.equal(h.channels.length,2,'WAL fallback subscribes after 5s without a private join');
  const row=msg('one','2026-10-31T10:00:00Z');h.channels[0].emit('broadcast','INSERT',{payload:{operation:'INSERT',record:row}});
  h.channels[1].emit('postgres_changes','INSERT',{eventType:'INSERT',new:row,old:{}});h.api.publishCommittedMessage('me',row);
  assert.equal(received.length,1);stop();h.c.advance(300);
});
test('rapid unmount/remount reuses a live channel, but waits for an in-flight removal before reconnecting',async()=>{
  const h=busHarness();let stop=h.api.subscribeInboxLive('me',()=>{});stop();h.c.advance(100);stop=h.api.subscribeInboxLive('me',()=>{});
  assert.equal(h.channels.length,1);assert.equal(h.removals.length,0);
  h.hold();stop();h.c.advance(300);assert.equal(h.removals.length,1);
  const newest=h.api.subscribeInboxLive('me',()=>{});assert.equal(h.channels.length,1);
  for(const channel of h.removals)channel.finishRemoval('ok');await tick();assert.equal(h.channels.length,2);newest();
});
test('WAL readiness refreshes even while the private topic is unavailable; one listener cannot break others',()=>{
  const h=busHarness();let ready=0,events=0;
  const stop1=h.api.subscribeInboxLive('me',()=>{throw Error('screen error')});const stop2=h.api.subscribeInboxLive('me',()=>events++,()=>ready++);
  h.c.advance(5000);h.channels[1].state='joined';h.channels[1].ready('SUBSCRIBED');h.c.advance(100);assert.equal(ready,1);
  h.channels[1].emit('postgres_changes','INSERT',insert(msg('one','now')));assert.equal(events,1);stop1();stop2();
});
function typingHarness(){
  const c=clock(),callbacks=[],calls=[];let appChange,resolve;let held=false;
  const app={currentState:'active',addEventListener:(_,fn)=>{appChange=fn;return {remove(){}}}};
  const api=loadStripped(url('typing'),{'react-native':{AppState:app},'./inboxLive':{subscribeInboxLive:(_,cb)=>{callbacks.push(cb);return()=>{}}},'./supabase':{supabase:{rpc:(_,args)=>{calls.push(args);return held?new Promise(r=>resolve=r):Promise.resolve({data:true})}}},'./net':{isOnline:()=>true}},['typingManager'],{...c,Date:class extends Date{static now(){return c.now}}});
  return {c,manager:api.typingManager,callbacks,calls,hold(){held=true},release(){held=false;resolve({data:true})},background(){app.currentState='background';appChange('background')}};
}
test('typing ignores old packets and self echoes, then expires if a stop packet is lost',()=>{
  const h=typingHarness(),states=[];const stop=h.manager.subscribe('c','me',s=>states.push(s));
  const emit=(sent_at,typing,user_id='peer')=>h.callbacks[0]({eventType:'typing',payload:{conversation_id:'c',user_id,sent_at,typing,recording:false}});
  emit(20,true);emit(10,false);emit(30,false,'me');assert.equal(states.at(-1).typing,true);
  h.c.advance(6500);assert.equal(states.at(-1).typing,false);stop();
});
test('a stop while typing RPC is in flight is delivered after it; account release prevents heartbeat revival',async()=>{
  const h=typingHarness();h.hold();const sending=h.manager.setTyping('c','me',true);await h.manager.setTyping('c','me',false);h.release();await sending;await tick();
  assert.equal(h.calls.length,2);assert.equal(h.calls[1].p_typing,false);
  h.hold();const again=h.manager.setTyping('c','me',true);h.manager.clearOwner('me');h.release();await again;h.c.advance(10000);await tick();assert.equal(h.calls.length,3);
});
test('a composer stop does not erase an ongoing recording announcement',async()=>{
  const h=typingHarness();await h.manager.setRecording('c','me',true);await h.manager.setTyping('c','me',false);
  assert.equal(h.calls.at(-1).p_recording,true);h.background();await tick();assert.equal(h.calls.at(-1).p_recording,false);
});
function receiptHarness(){
  const c=clock(),calls=[];let reconnect,resolve,hold=false;
  const api=loadStripped(url('messageReceipts'),{'./supabase':{supabase:{rpc:(_,args)=>{calls.push(args);return hold?new Promise(r=>resolve=r):Promise.resolve({error:null})}}},'./net':{isOnline:()=>true,onForeground:()=>{},onReconnect:cb=>reconnect=cb}},['queueRead','queueDelivered','clearMessageReceipts'],c);
  return {c,calls,api,reconnect:()=>reconnect(),hold(){hold=true},release(){hold=false;resolve({error:{code:'503'}})}};
}
test('read supersedes delivery and receipt bursts are batched',async()=>{
  const h=receiptHarness();h.api.queueDelivered(['a','b']);h.api.queueRead(['a']);h.c.advance(90);await tick();
  assert.equal(h.calls.length,2);assert.equal(h.calls[0].p_read,true);assert.equal(h.calls[0].p_message_ids.join(','),'a');assert.equal(h.calls[1].p_message_ids.join(','),'b');
});
test('a failed receipt from the previous account cannot requeue after sign-out',async()=>{
  const h=receiptHarness();h.hold();h.api.queueRead(['old']);h.c.advance(90);await tick();h.api.clearMessageReceipts();h.api.queueDelivered(['new']);h.release();await tick();h.c.advance(90);await tick();
  assert.equal(h.calls.length,2);assert.equal(h.calls[1].p_message_ids.join(','),'new');h.reconnect();h.c.advance(1000);await tick();assert.equal(h.calls.length,2);
});
test('database realtime topics and receipts enforce recipient ownership',()=>{
  const sql=readFileSync(new URL('../../supabase/migrations/202610310003_private_chat_live_events.sql',import.meta.url),'utf8');
  assert.match(sql,/as restrictive for insert/);assert.match(sql,/auth\.uid\(\)/);assert.match(sql,/v_sender in \(user_a, user_b\)/);
  assert.match(sql,/coalesce\(d\.read_at, now\(\)\)/);assert.match(sql,/v_receiver in\(c.user_a, c.user_b\)/);assert.match(sql,/p_message_ids\[1:200\]/);
});
test('a slow refresh cannot roll back live previews, unread, receipt edits or deleted previews',()=>{
  const stale=snapshot();const current={...snapshot(),previews:{c:{...msg('live','2026-10-31T12:00:00Z'),read_at:'now'}},unread:{c:3},rows:[{id:'c',last_message_at:'2026-10-31T12:00:00Z'}]};
  const merged=reducer.reconcileInboxRefresh(stale,current,new Set(['c']));assert.equal(merged.previews.c.id,'live');assert.equal(merged.previews.c.read_at,'now');assert.equal(merged.unread.c,3);assert.equal(merged.rows[0].last_message_at,current.rows[0].last_message_at);
  const deleted=reducer.reconcileInboxRefresh(stale,{...current,previews:{}},new Set(['c']));assert.equal(deleted.previews.c,undefined);
  const untouched=reducer.reconcileInboxRefresh(stale,current,new Set());assert.equal(untouched.previews.c.id,'newest');
});
test('the initial index refresh preserves a newer event received during its own request',()=>{
  const rows=reducer.reconcileInboxRows([{id:'c',last_message_at:'2026-10-31T10:00:00Z'}],[{id:'c',last_message_at:'2026-10-31T12:00:00Z'},{id:'new',last_message_at:'2026-10-31T13:00:00Z'}],new Set(['c','new']));assert.equal(rows.map(r=>r.id).join(','),'new,c');assert.equal(rows[1].last_message_at,'2026-10-31T12:00:00Z');
});
test('edits can return to an earlier value while duplicate echoes remain suppressed and the cache stays bounded',()=>{
  const h=busHarness(),events=[];const stop=h.api.subscribeInboxLive('me',event=>events.push(event));
  const send=content=>h.channels[0].emit('broadcast','UPDATE',{payload:{operation:'UPDATE',record:{...msg('id','now'),content}}});send('one');send('two');send('one');send('one');assert.equal(events.length,3);
  for(let i=0;i<1200;i++)h.api.publishCommittedMessage('me',msg(String(i),'now'));assert.equal(events.length,1203);stop();h.c.advance(300);
});
test('failed private topics recover without removing a healthy WAL fallback',async()=>{
  const h=busHarness();const stop=h.api.subscribeInboxLive('me',()=>{});h.c.advance(5000);const privateTopic=h.channels[0],wal=h.channels[1];wal.state='joined';privateTopic.state='errored';privateTopic.ready('CHANNEL_ERROR');h.c.advance(500);await tick();assert.equal(h.removals.includes(wal),false);assert.equal(h.removals.includes(privateTopic),true);assert.equal(h.channels.length,3);assert.equal(h.channels[2].topic,'inbox:me');stop();h.c.advance(300);
});
test('resume/reconnect requests catch-up even when the channel still appears joined',()=>{
  const h=busHarness();let ready=0;const stop=h.api.subscribeInboxLive('me',()=>{},()=>ready++);h.channels[0].state='joined';h.resume();h.reconnect();h.c.advance(100);assert.equal(ready,1);assert.equal(h.channels.length,1);stop();h.c.advance(300);
});
test('many visible inbox rows share a single typing receiver per account',()=>{
  const h=typingHarness(),stops=[];for(let i=0;i<100;i++)stops.push(h.manager.subscribe('c'+i,'me',()=>{}));assert.equal(h.callbacks.length,1);for(const stop of stops)stop();
});
test('web and native use the same authenticated typing RPC and peer event envelope',async()=>{
  const n=typingHarness();await n.manager.setTyping('c','me',true);
  const c=clock(),callbacks=[],calls=[];const doc={visibilityState:'visible',addEventListener(){}};
  const {typingManager}=loadStripped(new URL('../../lib/realtime/typing.ts',import.meta.url),{
    './typingInbox':{subscribeInboxLive:(_,cb)=>{callbacks.push(cb);return()=>{}}},
    '@/lib/supabase/client':{supabase:{rpc:async(name,args)=>{calls.push([name,args]);return{data:true}}}},
  },['typingManager'],{...c,document:doc,Date:class extends Date{static now(){return c.now}}});
  const states=[];const stop=typingManager.subscribe('c','peer',value=>states.push(value));callbacks[0]({eventType:'typing',payload:{conversation_id:'c',user_id:'me',typing:n.calls[0].p_typing,recording:false,sent_at:1}});assert.equal(states.at(-1),true);
  await typingManager.setTyping('c','peer',true);assert.equal(calls[0][0],'set_whisper_typing');assert.equal(calls[0][1].p_conversation_id,n.calls[0].p_conversation_id);assert.equal(calls[0][1].p_typing,n.calls[0].p_typing);c.advance(6500);assert.equal(states.at(-1),false);typingManager.clearOwner('peer');stop();
});
test('unmount during private-channel repair waits for that removal before allowing a same-topic remount',async()=>{
  const h=busHarness();let stop=h.api.subscribeInboxLive('me',()=>{});h.c.advance(5000);h.channels[1].state='joined';h.hold();h.channels[0].state='errored';h.channels[0].ready('CHANNEL_ERROR');h.c.advance(500);stop();h.c.advance(300);const count=h.channels.length;
  stop=h.api.subscribeInboxLive('me',()=>{});assert.equal(h.channels.length,count);for(const channel of h.removals)channel.finishRemoval('ok');await tick();assert.equal(h.channels.length,count+1,'remount recreates only the private topic; WAL waits for proof it is needed');stop();h.c.advance(300);for(const channel of h.removals)channel.finishRemoval('ok');await tick();
});
test('the web typing topic survives unmount/remount during a failed-topic removal without duplicate channels',async()=>{
  const c=clock(),channels=[],pending=[];const callbacks=new Map();
  const browser={addEventListener:(name,fn)=>callbacks.set(name,fn),removeEventListener:name=>callbacks.delete(name)};
  const doc={visibilityState:'visible',...browser};const api=loadStripped(new URL('../../lib/realtime/typingInbox.ts',import.meta.url),{'@/lib/supabase/client':{supabase:{
    channel:topic=>{const channel={topic,state:'joining',on(){return this},subscribe(fn){this.ready=fn;return this}};channels.push(channel);return channel},
    removeChannel:()=>new Promise(resolve=>pending.push(resolve)),
  }}},['subscribeInboxLive'],{...c,window:browser,document:doc});
  let stop=api.subscribeInboxLive('me',()=>{});channels[0].state='errored';channels[0].ready('CHANNEL_ERROR');c.advance(500);stop();stop=api.subscribeInboxLive('me',()=>{});assert.equal(channels.length,1);assert.ok(callbacks.has('online'));pending.shift()('ok');await tick();assert.equal(channels.length,2);
  // Cancel a scheduled retry, remount during teardown, and then fail again.
  // A retained cancelled timer handle must not suppress the new repair.
  channels[1].state='joined';channels[1].ready('SUBSCRIBED');channels[1].state='errored';channels[1].ready('CHANNEL_ERROR');stop();stop=api.subscribeInboxLive('me',()=>{});pending.shift()('ok');await tick();assert.equal(channels.length,3);
  channels[2].state='joined';channels[2].ready('SUBSCRIBED');channels[2].state='errored';channels[2].ready('CHANNEL_ERROR');c.advance(500);assert.equal(pending.length,1);stop();pending.shift()('ok');await tick();assert.equal(callbacks.has('online'),false);
});
