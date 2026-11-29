import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStripped } from './helpers/load-stripped.mjs';

const settle = async () => { for (let i=0;i<40;i++) await Promise.resolve(); };
function timers() {
  let now=0,id=0;const jobs=new Map();
  return { setTimeout(fn,delay){const key=++id;jobs.set(key,{at:now+delay,fn});return key},clearTimeout(key){jobs.delete(key)},
    async tick(ms){const until=now+ms;await settle();for(;;){const next=[...jobs].sort((a,b)=>a[1].at-b[1].at)[0];if(!next||next[1].at>until)break;now=next[1].at;jobs.delete(next[0]);next[1].fn();await settle()}now=until;await settle()},
    jobs, get now(){return now} };
}
function appState() {
  const listeners=new Set();return {currentState:'active',addEventListener(_,fn){listeners.add(fn);return{remove(){listeners.delete(fn)}}},change(value){this.currentState=value;for(const fn of [...listeners])fn(value)}};
}
function network() {
  const clock=timers(),app=appState();let fetches=0,healthy=false,held=null;
  const api=loadStripped(new URL('../lib/net.ts',import.meta.url),{'react-native':{AppState:app},react:{}},
    ['reportReachable','reportUnreachable','onReconnect','isOnline','getNetworkState','withReachability','checkConnectionNow','startNetworkMonitor'],
    {...clock,AbortController,TypeError,process:{env:{EXPO_PUBLIC_SUPABASE_URL:'https://test.supabase.co'}},fetch:async()=>{fetches++;if(held)return held;if(!healthy)throw new TypeError('Network request failed');return{status:200}}});
  return {...api,clock,app,get fetches(){return fetches},healthy(){healthy=true},hold(value){held=value}};
}
test('reconnect listeners can send immediately because the state is already usable',()=>{
  const n=network();let usable=false;n.reportUnreachable();n.onReconnect(()=>{usable=n.isOnline()});n.reportReachable();assert.equal(usable,true);
});
test('failed probes keep rescheduling and recover without another request or navigation',async()=>{
  /* The probe backoff is lib/net.ts BACKOFF_MS = [1s, 2s, 3s, 5s]: every failed
     probe schedules the next one, so the device recovers on its own. */
  const n=network();n.reportUnreachable();
  await n.clock.tick(2000);assert.equal(n.fetches,1);
  await n.clock.tick(5000);assert.equal(n.fetches,3);
  n.healthy();await n.clock.tick(10000);assert.equal(n.isOnline(),true);assert.equal(n.fetches,4);
});
test('pending work can bypass the idle probe backoff',async()=>{
  const n=network();n.reportUnreachable();await n.clock.tick(2000);n.healthy();n.checkConnectionNow();await settle();assert.equal(n.fetches,2);assert.equal(n.isOnline(),true);
});
test('a stale failed probe cannot undo a newer confirmed message connection',async()=>{
  const n=network();let reject;const held=new Promise((_,fail)=>{reject=fail});n.hold(held);n.reportUnreachable();await n.clock.tick(2000);n.reportReachable();reject(new TypeError('Network request failed'));await settle();assert.equal(n.isOnline(),true);
});
test('wrapped PostgREST transport errors do not falsely declare a live connection',async()=>{
  const n=network();await n.withReachability(async()=>({error:{message:'TypeError: Network request failed'}}));assert.equal(n.isOnline(),false);
  await n.withReachability(async()=>({error:{message:'Permission denied',code:'42501'}}));assert.equal(n.isOnline(),true);
});
const entry=(id,owner='me')=>({id,conversationId:'chat',senderId:owner,content:id,replyToId:null});
function outbox({stored=[],read}={}) {
  const clock=timers(),app=appState(),reconnect=new Set(),resume=new Set();let online=true,checks=0;const writes=[];
  let owner=null;const disk=new Map(),migrated=new Set();
  const store={acknowledgeOutboxRow:async(_id,key)=>{disk.delete(key)},readOutboxRows:async id=>{if(!migrated.has(id)){let rows=stored;if(read)rows=JSON.parse(await read());for(const row of rows)if(row.senderId===id)disk.set(row.id,{...row});migrated.add(id)}return [...disk.values()].filter(row=>row.senderId===id)},writeOutboxRow:async(id,row)=>{disk.set(row.id,{...row});writes.push([...disk.values()])},deleteOutboxRow:async(_id,key)=>{disk.delete(key)}};
  const api=loadStripped(new URL('../lib/outbox.ts',import.meta.url),{
    './localFirst/outboxStore':store, './localFirst/account':{localAccount:()=>owner,onLocalAccountChange:()=>()=>{}},
    './storage':{kvGetAsync:read??(async()=>JSON.stringify(stored)),kvSetAsync:async(_,data)=>{writes.push(JSON.parse(data))}},
    react:{},'react-native':{AppState:app},'./observeBridge':{beginObserveTiming:()=>0,recordObserveEvent(){}},
    './net':{beginSync(){},endSync(){},isOnline:()=>online,isTransportError:error=>/network|offline|timeout/i.test(String(error)),
      reportUnreachable(){online=false},checkConnectionNow(){checks++},onReconnect(fn){reconnect.add(fn);return()=>reconnect.delete(fn)},onForeground(fn){resume.add(fn);return()=>resume.delete(fn)}},
  },['loadOutbox','setOutboxAccount','enqueue','flushOutbox','getOutbox','registerOutboxSender','startOutbox','kickOutbox','retryOutboxEntry'],{...clock,Date:class extends Date{static now(){return clock.now}},TypeError});
  return {...api,setOutboxAccount:value=>{owner=value;api.setOutboxAccount(value)},clock,app,writes,get checks(){return checks},setOnline(value){online=value},reconnect(){online=true;for(const fn of reconnect)fn()}};
}
test('a queued message sends on reconnect while the user stays elsewhere in the app',async()=>{
  const q=outbox();q.setOutboxAccount('me');q.setOnline(false);const sent=[];
  q.registerOutboxSender(async row=>{sent.push(row.id);return{ok:true,messageId:'server'}});const stop=q.startOutbox();
  await q.enqueue(entry('one'));assert.equal(sent.length,0);q.reconnect();await settle();assert.deepEqual(sent,['one']);assert.equal(q.getOutbox().length,0);stop();
});
test('a transport failure schedules another check and retries after recovery, preserving ids/order',async()=>{
  const q=outbox();q.setOutboxAccount('me');let broken=true;const sent=[];
  q.registerOutboxSender(async row=>{if(broken)return{ok:false,error:'Network request failed'};sent.push(row.id);return{ok:true,messageId:row.id}});
  const stop=q.startOutbox();await q.enqueue(entry('a'));await q.enqueue(entry('b'));await settle();assert.equal(q.getOutbox().length,2);
  await q.clock.tick(3000);assert.equal(q.getOutbox()[0].state,"waiting");broken=false;q.reconnect();await settle();assert.deepEqual(sent,['a','b']);assert.equal(q.getOutbox().length,0);stop();
});
test('concurrent hydration/drains send once and do not overwrite a newly enqueued message',async()=>{
  let resolve;const waiting=new Promise(r=>{resolve=r});const q=outbox({read:()=>waiting});q.setOutboxAccount('me');let sends=0;
  const send=async row=>{sends++;return{ok:true,messageId:row.id}};
  const a=q.flushOutbox(send),b=q.flushOutbox(send),added=q.enqueue(entry('new'));
  resolve(JSON.stringify([{...entry('old'),createdAt:1,attempts:0}]));await Promise.all([a,b,added]);await q.flushOutbox(send);
  assert.equal(sends,2);assert.equal(q.getOutbox().length,0);
});
test('thrown network failures remain pending; policy refusals wait for explicit Retry',async()=>{
  const q=outbox();q.setOutboxAccount('me');await q.enqueue(entry('a'));
  await q.flushOutbox(async()=>{throw new TypeError('Network request failed')});assert.equal(q.getOutbox()[0].error,null);
  await q.clock.tick(3000);q.setOnline(true);await q.flushOutbox(async()=>({ok:false,error:'Permission denied'}));assert.equal(q.getOutbox()[0].error,'Permission denied');let tries=0;
  await q.flushOutbox(async()=>{tries++;return{ok:true,messageId:'a'}});assert.equal(tries,0);await q.retryOutboxEntry('a');await q.flushOutbox(async()=>{tries++;return{ok:true,messageId:'a'}});assert.equal(tries,1);
});
test('retry work pauses in background and resumes on foreground without sending another account’s messages',async()=>{
  const q=outbox();q.setOutboxAccount('me');q.setOnline(false);const sent=[];q.registerOutboxSender(async row=>{sent.push(row.senderId);return{ok:true,messageId:row.id}});const stop=q.startOutbox();
  await q.enqueue(entry('a'));await assert.rejects(q.enqueue(entry('foreign','other')),/Sign in/);q.app.change('background');const count=q.checks;await q.clock.tick(8000);assert.equal(q.checks,count);
  q.setOnline(true);q.app.change('active');await settle();assert.deepEqual(sent,['me']);assert.equal(q.getOutbox().length,0);stop();
});
test('pending bubbles show only a clock and transfer ownership to the durable queue',()=>{
  const screen=readFileSync(new URL('../app/conversation.tsx',import.meta.url),'utf8');assert.match(screen,/accessibilityLabel="Waiting to send"/);assert.doesNotMatch(screen,/isSending \? "Sending" : "Queued"|showToast\("Queued/);
  assert.match(screen,/map\(pendingMessage\)/);assert.match(screen,/confirmedClientIds\.has\(entry.id\)/);
});
