import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import path from 'node:path';
const require=createRequire(import.meta.url),React=require('react'),Renderer=require('react-test-renderer'),load=require('./helpers/load-tsx.cjs');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const OWNER='11111111-1111-1111-1111-111111111111',OTHER='22222222-2222-2222-2222-222222222222';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve}};
const filename=name=>path.resolve(import.meta.dirname,'../lib/'+name);
function harness({userId,sessionWait,stored=new Map()}={}){
 let latest,view,checkout,network;const appEvents=new Set(),calls=[];
 const pending=load(filename('pendingCoinPayments.ts'),{'./storage':{
  kvSetAsync:async(k,v)=>stored.set(k,v),kvGetAsync:async k=>stored.get(k)??null,kvDeleteAsync:async k=>stored.delete(k),kvKeysAsync:async prefix=>[...stored.keys()].filter(k=>k.startsWith(prefix)),
 }});
 const Context=React.createContext(null),popup={checkout:config=>{checkout=config;calls.push(config)}};
 const app={currentState:'active',addEventListener:(_,fn)=>{appEvents.add(fn);return{remove:()=>appEvents.delete(fn)}}};
 const session={user:{id:OWNER},access_token:'owner-token'};
 const {useCoinPurchase}=load(filename('paystack.ts'),{
  'react-native':{AppState:app},'react-native-paystack-webview':{PaystackContext:Context},'./pendingCoinPayments':pending,
  './net':{isOnline:()=>true,onReconnect:fn=>{network=fn;return()=>{network=null}}},
  './feed':{apiBase:()=> 'https://api.test'},'./coins':{MIN_COIN_PURCHASE:100,HARD_CAP_COIN_PURCHASE:1000000,MASKED_EMAIL:'whisper.anonymous.app@gmail.com',isPurchasableCoinAmount:n=>Number.isSafeInteger(n)&&n>=100,chargeKoboForCoins:(n,region,rate)=>n*(region==='ngn'?1000:rate)},
  './currency':{getCountryInfo:()=>({ngnRegion:true})},
  './supabase':{authRequest:(_,fn)=>fn(),supabase:{auth:{getSession:async()=>{if(sessionWait)await sessionWait.promise;return{data:{session}}}}}},
 });
 function Probe(){latest=useCoinPurchase(userId);return null}
 return{stored,pending,calls,appEvents,get checkout(){return checkout},get hook(){return latest},async mount(){await Renderer.act(async()=>{view=Renderer.create(React.createElement(Context.Provider,{value:{popup}},React.createElement(Probe)))})},async unmount(){await Renderer.act(async()=>view?.unmount());assert.equal(appEvents.size,0)},reconnect(){network?.()},async flush(){await Renderer.act(async()=>{})}};
}
async function open(h,coins=1503){let task;await Renderer.act(async()=>{task=h.hook.purchase(coins,{country:{ngnRegion:true},rates:{NGN:1600}})});return{task};}
process.env.EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY='pk_test';
test('native checkout persists exact quantity, passes naira once, verifies its own reference and ignores cancel during verification',async()=>{
 const h=harness(),waiting=deferred(),realFetch=globalThis.fetch;let request;
 globalThis.fetch=async(url,options)=>{
  // The store asks the server to open the purchase first; this case exercises
  // the offline fallback, so that call fails fast and the legacy local
  // reference is used — the same checkout the app has always opened.
  if(String(url).includes('/api/paystack/initialize'))return new Response(JSON.stringify({error:'offline'}),{status:503});
  request={url,options};return waiting.promise};await h.mount();
 try{
  const {task}=await open(h);assert.equal(h.checkout.amount,15030);assert.equal(h.checkout.metadata.coins,1503);assert.equal((await h.pending.pendingCoinPayments(OWNER)).length,1);let confirming;
  await Renderer.act(async()=>{confirming=h.checkout.onSuccess({reference:'forged-reference'});h.checkout.onCancel()});
  assert.equal(JSON.parse(request.options.body).reference,h.checkout.reference);
  await Renderer.act(async()=>{waiting.resolve(new Response(JSON.stringify({success:true,balance:1753,coins:1503}),{status:200}));await confirming;});
  assert.deepEqual(await task,{kind:'credited',balance:1753,coins:1503});assert.equal((await h.pending.pendingCoinPayments(OWNER)).length,0);assert.equal(h.hook.busyCoins,null);
 }finally{globalThis.fetch=realFetch;await h.unmount()}
});
test('native checkout uses the server-created purchase reference and amount when the backend supports it',async()=>{
 const realFetch=globalThis.fetch;let initializeRequest,verifyRequest;
 globalThis.fetch=async(url,options)=>{
  if(String(url).includes('/api/paystack/initialize')){
   initializeRequest=JSON.parse(options.body);
   return new Response(JSON.stringify({reference:'whisper_server_purchase_2000',amountKobo:2000000,coins:2000,currency:'NGN',region:'ngn',email:'whisper.anonymous.app@gmail.com'}),{status:200});
  }
  verifyRequest=JSON.parse(options.body);
  return new Response(JSON.stringify({success:true,balance:2000,coins:2000}),{status:200});
 };
 const h=harness();await h.mount();
 try{
  const {task}=await open(h,2000);
  assert.equal(initializeRequest.coins,2000,'the server is asked for the quantity, never a price');
  assert.equal(h.checkout.reference,'whisper_server_purchase_2000','the checkout uses the server reference');
  assert.equal(h.checkout.amount,20000,'the naira amount is the server amountKobo / 100');
  assert.deepEqual((await h.pending.pendingCoinPayments(OWNER)).map(x=>x.reference),['whisper_server_purchase_2000']);
  let confirming;await Renderer.act(async()=>{confirming=h.checkout.onSuccess()});
  await Renderer.act(async()=>{await confirming});
  assert.deepEqual(await task,{kind:'credited',balance:2000,coins:2000});
  assert.equal(verifyRequest.reference,'whisper_server_purchase_2000');
 }finally{globalThis.fetch=realFetch;await h.unmount()}
});
test('native cancellation settles once without minting, keeps a reference for a late confirmed charge',async()=>{
 const realFetch=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify({error:'offline'}),{status:503});
 const h=harness();await h.mount();try{const {task}=await open(h);await Renderer.act(async()=>h.checkout.onCancel());assert.equal((await task).kind,'cancelled');assert.equal((await h.pending.pendingCoinPayments(OWNER)).length,1);assert.equal(h.hook.busyCoins,null)}finally{globalThis.fetch=realFetch;await h.unmount()}
});
test('two rapid presses before session lookup resolves open only one gateway checkout',async()=>{
 const realFetch=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify({error:'offline'}),{status:503});
 const sessionWait=deferred(),h=harness({sessionWait});await h.mount();let a,b;
 try{await Renderer.act(async()=>{a=h.hook.purchase(1503,{country:{ngnRegion:true},rates:null});b=h.hook.purchase(1503,{country:{ngnRegion:true},rates:null})});assert.equal((await b).kind,'rejected');await Renderer.act(async()=>sessionWait.resolve());assert.equal(h.calls.length,1);await Renderer.act(async()=>h.checkout.onCancel());assert.equal((await a).kind,'cancelled')}finally{globalThis.fetch=realFetch;await h.unmount()}
});
test('pending and temporary server failures never announce native credit and retain recovery records',async()=>{
 const realFetch=globalThis.fetch;
 try{for(const status of [202,401,429,503]){const h=harness();globalThis.fetch=async(url)=>new Response(JSON.stringify({pending:true}),{status:String(url).includes('/api/paystack/initialize')?503:status});await h.mount();try{const{task}=await open(h);await Renderer.act(async()=>h.checkout.onSuccess());assert.equal((await task).kind,status===202?'pending':'network');assert.equal((await h.pending.pendingCoinPayments(OWNER)).length,1)}finally{await h.unmount()}}}finally{globalThis.fetch=realFetch}
});
test('durable references recover on wallet remount using the signed-in owner only',async()=>{
 const stored=new Map(),first=harness({stored});await first.pending.rememberCoinPayment(OWNER,{reference:'paid-before-process-death',coins:1537});await first.pending.rememberCoinPayment(OTHER,{reference:'other-user-payment',coins:100});
 const realFetch=globalThis.fetch,calls=[];globalThis.fetch=async(_,opts)=>{calls.push(JSON.parse(opts.body).reference);return new Response(JSON.stringify({success:true,balance:1600,coins:1537}),{status:200})};const h=harness({userId:OWNER,stored});
 try{await h.mount();await h.flush();assert.deepEqual(calls,['paid-before-process-death']);assert.equal(h.hook.recoveredPayment.coins,1537);assert.equal((await h.pending.pendingCoinPayments(OWNER)).length,0);assert.equal((await h.pending.pendingCoinPayments(OTHER)).length,1)}finally{globalThis.fetch=realFetch;await h.unmount()}
});
test('multiple pending purchases survive without overwriting each other',async()=>{
 const h=harness();await h.pending.rememberCoinPayment(OWNER,{reference:'first',coins:101});await h.pending.rememberCoinPayment(OWNER,{reference:'second',coins:203});assert.deepEqual((await h.pending.pendingCoinPayments(OWNER)).map(x=>x.coins),[101,203]);await h.pending.forgetCoinPayment(OWNER,'first');assert.equal((await h.pending.pendingCoinPayments(OWNER))[0].reference,'second');
});

test('SDK gateway error events invoke the checkout error callback and close the sheet',()=>{
 const utilsPath=require.resolve('react-native-paystack-webview/production/lib/utils.js');
 const utils=load(utilsPath,{'react-native':{}});const results=[];
 utils.handlePaystackMessage({event:{nativeEvent:{data:JSON.stringify({event:'error',error:{message:'test error'}})}},params:{onError:e=>results.push(e.message)},close:()=>results.push('closed')});
 assert.deepEqual(results,['test error','closed']);
});
test('Android checkout back cancellation and WebView load failure release the native modal',async()=>{
 const utils=load(require.resolve('react-native-paystack-webview/production/lib/utils.js'),{'react-native':{}});
 const {PaystackProvider,PaystackContext}=load(require.resolve('react-native-paystack-webview/production/lib/PaystackProvider.js'),{
  'react-native':{Modal:'Modal',ActivityIndicator:'ActivityIndicator'},'react-native-webview':{WebView:'WebView'},'react-native-safe-area-context':{SafeAreaView:'SafeAreaView'},'./styles':{styles:{container:{}}},'./utils':utils,
 });
 let context,view,cancels=0,errors=0;function Probe(){context=React.useContext(PaystackContext);return null}
 await Renderer.act(async()=>{view=Renderer.create(React.createElement(PaystackProvider,{publicKey:'pk_test'},React.createElement(Probe)))});
 try{
  const config={email:'payer@test.invalid',amount:1000,onSuccess:()=>{},onCancel:()=>cancels++,onError:()=>errors++};
  await Renderer.act(async()=>context.popup.checkout(config));assert.equal(view.root.findByType('Modal').props.visible,true);
  await Renderer.act(async()=>view.root.findByType('Modal').props.onRequestClose());assert.equal(cancels,1);assert.equal(view.root.findByType('Modal').props.visible,false);
  await Renderer.act(async()=>context.popup.checkout(config));await Renderer.act(async()=>view.root.findByType('WebView').props.onError());assert.equal(errors,1);assert.equal(view.root.findByType('Modal').props.visible,false);
 }finally{await Renderer.act(async()=>view.unmount())}
});
