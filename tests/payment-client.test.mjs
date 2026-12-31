import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkoutCallbacks, paymentVerification } from '../shared/paymentVerification.ts';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve}};
test('HTTP 202 never becomes credited, even with success-like fields',()=>{
 assert.deepEqual(paymentVerification(202,{success:true,balance:1500,coins:1500}),{kind:'pending'});
});
test('only explicit valid settlement confirms the exact purchased quantity',()=>{
 assert.deepEqual(paymentVerification(200,{success:true,balance:1753,coins:1503}),{kind:'credited',balance:1753,coins:1503});
 for(const body of [{},{success:false},{success:true},{success:true,balance:'1500',coins:1500},{success:true,balance:1500,coins:0},{success:true,balance:1500,coins:1.5}]) assert.equal(paymentVerification(200,body).kind,'network');
});
test('a negative balance is a refund-clawback debt, still a valid settlement',()=>{
 assert.deepEqual(paymentVerification(200,{success:true,balance:-250,coins:1500}),{kind:'credited',balance:-250,coins:1500});
});
test('temporary verification failures retain references for retry',()=>{
 for(const status of [401,408,429,500,502,503]) assert.equal(paymentVerification(status,{error:'technical detail'}).kind,'network');
 assert.equal(paymentVerification(403,{error:'database details'}).kind,'rejected');
 assert.doesNotMatch(paymentVerification(403,{error:'database details'}).error,/database/);
});
test('closing the sheet while verification runs cannot replace a successful credit with cancel',async()=>{
 const waiting=deferred(),results=[];let requests=0;
 const cb=checkoutCallbacks(async()=>{requests++;return waiting.promise},r=>results.push(r),'cancel','error','retry');
 const task=cb.onSuccess();cb.onCancel();cb.onError();await cb.onSuccess();
 waiting.resolve('paid');await task;cb.onCancel();assert.equal(requests,1);assert.deepEqual(results,['paid']);
});
test('cancel closes once, grants nothing and does not start verification',async()=>{
 let requests=0;const results=[];const cb=checkoutCallbacks(async()=>{requests++;return'paid'},r=>results.push(r),'cancel','error','retry');
 cb.onCancel();cb.onCancel();await cb.onSuccess();assert.equal(requests,0);assert.deepEqual(results,['cancel']);
});
test('a failed verification returns a retryable outcome and releases checkout',async()=>{
 const results=[];const cb=checkoutCallbacks(async()=>{throw Error('timeout')},r=>results.push(r),'cancel','error','retry');await cb.onSuccess();assert.deepEqual(results,['retry']);
});

// Exercise the actual browser helpers (including storage), not a duplicate.
const {readFileSync}=await import('node:fs');
const {createRequire}=await import('node:module');
const {default:vm}=await import('node:vm');
const require=createRequire(import.meta.url),ts=require('typescript');
function browser(){
 const source=readFileSync(new URL('../app/coins/page.tsx',import.meta.url),'utf8');
 const helpers=source.slice(source.indexOf('const PENDING_PAYMENT_KEY'),source.indexOf('export default function CoinsPage'));
 const storage=()=>{const map=new Map();return{map,setItem:(k,v)=>map.set(k,v),getItem:k=>map.get(k)??null,removeItem:k=>map.delete(k),key:i=>[...map.keys()][i]??null,get length(){return map.size}}};
 const localStorage=storage(),sessionStorage=storage(),sandbox={exports:{},localStorage,sessionStorage,Date,Map,Number,JSON,AbortSignal,paymentVerification};
 vm.runInNewContext(ts.transpileModule(helpers+'\nexports.helpers={stashPendingPayment,loadPendingPayments,clearPendingPayment,verifyReference};',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,sandbox);
 return{...sandbox.exports.helpers,localStorage,sessionStorage,sandbox};
}
test('web pending references survive new purchases and are isolated per signed-in user',()=>{
 const b=browser();b.stashPendingPayment('alice','one',103);b.stashPendingPayment('alice','two',254);b.stashPendingPayment('bob','three',1000);
 assert.deepEqual(Array.from(b.loadPendingPayments('alice'),p=>p.coins),[103,254]);assert.equal(b.sessionStorage.length,0,'durable localStorage, not tab-only session storage');
 b.clearPendingPayment('alice','one');assert.equal(b.loadPendingPayments('alice')[0].reference,'two');assert.equal(b.loadPendingPayments('bob').length,1);
});
test('web confirmation request treats pending and outages honestly and sends only its reference',async()=>{
 const b=browser();let request;b.sandbox.fetch=async(_url,opts)=>{request=opts;return new Response(JSON.stringify({pending:true}),{status:202})};assert.equal((await b.verifyReference('token','ref')).kind,'pending');assert.deepEqual(JSON.parse(request.body),{reference:'ref'});
 b.sandbox.fetch=async()=>new Response('{}',{status:503});assert.equal((await b.verifyReference('token','ref')).kind,'network');
});
