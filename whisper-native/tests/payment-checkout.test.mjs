import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import path from 'node:path';
const require=createRequire(import.meta.url),React=require('react'),Renderer=require('react-test-renderer'),load=require('./helpers/load-tsx.cjs');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
/* The checkout flows below are the direct-distribution Android build; the
   store-policy gate itself is covered in tests/payment-security.test.mjs. */
process.env.EXPO_PUBLIC_WHISPER_DISTRIBUTION='direct';
const OWNER='11111111-1111-4111-8111-111111111111',OTHER='22222222-2222-4222-8222-222222222222';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve}};
const filename=name=>path.resolve(import.meta.dirname,'../lib/'+name);
function harness({userId,sessionWait,stored=new Map(),serverRows=[]}={}){
 let latest,view,network;const appEvents=new Set(),calls=[],filters=[];
 const pending=load(filename('pendingCoinPayments.ts'),{'./storage':{
  kvSetAsync:async(k,v)=>stored.set(k,v),kvGetAsync:async k=>stored.get(k)??null,kvDeleteAsync:async k=>stored.delete(k),kvKeysAsync:async prefix=>[...stored.keys()].filter(k=>k.startsWith(prefix)),
 }});
 const app={currentState:'active',addEventListener:(_,fn)=>{appEvents.add(fn);return{remove:()=>appEvents.delete(fn)}}};
 const session={user:{id:OWNER},access_token:'owner-token'};
 const query={select(){return query},eq(key,value){filters.push([key,value]);return query},neq(key,value){filters.push([key,value]);return query},gte(){return query},order(){return query},limit:async()=>({data:serverRows,error:null})};
 const mod=load(filename('paystack.ts'),{
  'react-native':{AppState:app,Platform:{OS:'android'},Linking:{openURL:async url=>{calls.push(url);app.currentState='background'}}},'./pendingCoinPayments':pending,
  './net':{isOnline:()=>true,onReconnect:fn=>{network=fn;return()=>{network=null}}},
  './feed':{apiBase:()=> 'https://api.test'},'./coins':{MIN_COIN_PURCHASE:100,HARD_CAP_COIN_PURCHASE:1000000,MASKED_EMAIL:'whisper.anonymous.app@gmail.com',isPurchasableCoinAmount:n=>Number.isSafeInteger(n)&&n>=100,chargeKoboForCoins:(n,region,rate)=>n*(region==='ngn'?1000:rate)},
  './currency':{getCountryInfo:()=>({ngnRegion:true})},
  './supabase':{authRequest:(_,fn)=>fn(),supabase:{from:()=>query,auth:{getSession:async()=>{if(sessionWait)await sessionWait.promise;return{data:{session}}}}}},
 });
 const {useCoinPurchase}=mod;
 function Probe(){latest=useCoinPurchase(userId);return null}
 return{mod,stored,pending,calls,filters,appEvents,get hook(){return latest},async mount(){await Renderer.act(async()=>{view=Renderer.create(React.createElement(Probe))})},async unmount(){await Renderer.act(async()=>view?.unmount());assert.equal(appEvents.size,0)},async resume(){app.currentState='active';await Renderer.act(async()=>{for(const fn of appEvents)fn('active')})},async flush(){await Renderer.act(async()=>{})}};
}
async function open(h,coins=1503){let result;await Renderer.act(async()=>{result=await h.hook.purchase(coins,{country:{ngnRegion:true},rates:{NGN:1600}})});return result;}
const checkout={reference:'whisper_server_purchase',amountKobo:1503000,region:'ngn',authorizationUrl:'https://checkout.paystack.com/secure-checkout'};

test('initialization failure never opens an unrecorded checkout',async()=>{
 const realFetch=globalThis.fetch,h=harness();globalThis.fetch=async()=>new Response('{}',{status:503});await h.mount();
 try{assert.equal((await open(h)).kind,'rejected');assert.equal(h.calls.length,0);assert.equal((await h.pending.pendingCoinPayments(OWNER)).length,0);assert.equal(h.hook.busyCoins,null)}finally{globalThis.fetch=realFetch;await h.unmount()}
});
test('native opens the server HTTPS checkout and saves the exact quantity before handing off',async()=>{
 const realFetch=globalThis.fetch,h=harness();let request;
 globalThis.fetch=async(url,options)=>{request=JSON.parse(options.body);return new Response(JSON.stringify(checkout))};await h.mount();
 try{assert.equal((await open(h)).kind,'pending');assert.deepEqual(request,{coins:1503,hosted:true,distribution:'direct'});assert.deepEqual(h.calls,[checkout.authorizationUrl]);assert.deepEqual((await h.pending.pendingCoinPayments(OWNER)).map(p=>[p.reference,p.coins]),[[checkout.reference,1503]]);assert.equal(h.hook.busyCoins,null)}finally{globalThis.fetch=realFetch;await h.unmount()}
});
test('untrusted and insecure checkout URLs cannot be opened',async()=>{
 const realFetch=globalThis.fetch;
 try{for(const url of ['http://checkout.paystack.com/test','https://paystack.example/test','javascript:alert(1)','https://attacker@checkout.paystack.com/test']){
  const h=harness();globalThis.fetch=async()=>new Response(JSON.stringify({...checkout,authorizationUrl:url}));await h.mount();
  try{assert.equal((await open(h)).kind,'rejected');assert.equal(h.calls.length,0)}finally{await h.unmount()}
 }}finally{globalThis.fetch=realFetch}
});
test('two rapid presses before session lookup resolves open only one checkout',async()=>{
 const realFetch=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify(checkout));const sessionWait=deferred(),h=harness({sessionWait});await h.mount();let a,b;
 try{await Renderer.act(async()=>{a=h.hook.purchase(1503,{country:{ngnRegion:true},rates:null});b=h.hook.purchase(1503,{country:{ngnRegion:true},rates:null})});assert.equal((await b).kind,'rejected');await Renderer.act(async()=>{sessionWait.resolve();await a});assert.equal(h.calls.length,1);assert.equal((await a).kind,'pending')}finally{globalThis.fetch=realFetch;await h.unmount()}
});
test('returning from checkout verifies immediately even within the reconciliation cooldown',async()=>{
 const realFetch=globalThis.fetch,h=harness({userId:OWNER}),verified=[];
 globalThis.fetch=async(url,options)=>{if(String(url).includes('/initialize'))return new Response(JSON.stringify(checkout));verified.push(JSON.parse(options.body).reference);return new Response(JSON.stringify({success:true,balance:1753,coins:1503}))};await h.mount();
 try{await open(h);assert.equal(h.calls.length,1);await h.resume();await h.flush();assert.deepEqual(verified,[checkout.reference]);assert.equal(h.hook.recoveredPayment.coins,1503);assert.equal((await h.pending.pendingCoinPayments(OWNER)).length,0)}finally{globalThis.fetch=realFetch;await h.unmount()}
});
test('server purchase history recovers a paid reference lost by an older app without touching another owner',async()=>{
 const realFetch=globalThis.fetch,stored=new Map(),h=harness({userId:OWNER,stored,serverRows:[{reference:'lost-paid-reference',coins:100}]}),calls=[];
 await h.pending.rememberCoinPayment(OTHER,{reference:'other-account',coins:200});
 globalThis.fetch=async(url,options)=>{calls.push(JSON.parse(options.body).reference);return new Response(JSON.stringify({success:true,balance:100,coins:100}))};
 try{await h.mount();await h.flush();assert.deepEqual(calls,['lost-paid-reference']);assert.ok(h.filters.some(([key,value])=>key==='user_id'&&value===OWNER));assert.equal(h.hook.recoveredPayment.coins,100);assert.equal((await h.pending.pendingCoinPayments(OTHER)).length,1)}finally{globalThis.fetch=realFetch;await h.unmount()}
});
test('pending, amount-review and transport failures keep the reference; only definitive failure clears it',async()=>{
 const realFetch=globalThis.fetch;
 try{for(const [status,body,retained]of[[202,{pending:true},true],[401,{},true],[429,{},true],[503,{},true],[400,{error:'Amount mismatch'},true],[400,{definitiveFailure:true},false]]){
  const h=harness({userId:OWNER});await h.pending.rememberCoinPayment(OWNER,{reference:'needs-confirmation',coins:100});globalThis.fetch=async()=>new Response(JSON.stringify(body),{status});
  try{await h.mount();await h.flush();assert.equal((await h.pending.pendingCoinPayments(OWNER)).length,retained?1:0);assert.equal(h.hook.recoveredPayment,null)}finally{await h.unmount()}
 }}finally{globalThis.fetch=realFetch}
});
test('multiple pending purchases remain separate',async()=>{
 const h=harness();await h.pending.rememberCoinPayment(OWNER,{reference:'first',coins:101});await h.pending.rememberCoinPayment(OWNER,{reference:'second',coins:203});assert.deepEqual((await h.pending.pendingCoinPayments(OWNER)).map(p=>p.coins),[101,203]);await h.pending.forgetCoinPayment(OWNER,'first');assert.equal((await h.pending.pendingCoinPayments(OWNER))[0].reference,'second');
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

test('a refused checkout says why, instead of one blanket "temporarily unavailable"',async()=>{
 const realFetch=globalThis.fetch;
 try{
  /* Every one of these used to arrive at the buyer as "Checkout is temporarily
     unavailable" — a sentence that names no cause, suggests no action, and made
     a gateway error indistinguishable from an expired session. */
  const cases=[
   [401,null,/sign in again/i],
   [403,null,/sign in again/i],
   [429,{error:'You already have several payments open. Finish or close one before starting another.'},/several payments open/i],
   [400,{error:'The minimum coin purchase is 100 whole coins.'},/minimum coin purchase is 100/i],
   [503,{error:'Payments are temporarily unavailable.'},/temporarily unavailable/i],
   [500,null,/aren't available|temporarily unavailable/i],
  ];
  for(const [status,body,pattern] of cases){
   const h=harness();globalThis.fetch=async()=>new Response(JSON.stringify(body??{}),{status});await h.mount();
   try{
    const outcome=await open(h);
    assert.equal(outcome.kind,'rejected',`status ${status} is a refusal`);
    assert.match(outcome.error,pattern,`status ${status} says why: ${outcome.error}`);
    assert.equal(h.calls.length,0,'no gateway was opened');
    assert.equal((await h.pending.pendingCoinPayments(OWNER)).length,0,'nothing was remembered as pending');
   }finally{await h.unmount()}
  }
 }finally{globalThis.fetch=realFetch}
});
test('a checkout that never reached the server reads as a connection problem',async()=>{
 const realFetch=globalThis.fetch,h=harness();
 globalThis.fetch=async()=>{throw new TypeError('Network request failed')};await h.mount();
 try{
  const outcome=await open(h);
  assert.equal(outcome.kind,'rejected');
  assert.match(outcome.error,/connection/i);
  assert.equal(h.calls.length,0);
  assert.match(h.mod.describeStartFailure({status:502,error:null}),/aren't available|temporarily unavailable|couldn't start/i);
 }finally{globalThis.fetch=realFetch;await h.unmount()}
});
