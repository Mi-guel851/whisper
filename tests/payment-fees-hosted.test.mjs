import assert from 'node:assert/strict';
import {test} from 'node:test';
import {register} from 'node:module';
register('./payment/hooks.mjs',import.meta.url);
process.env.NEXT_PUBLIC_SUPABASE_URL='https://db.test';process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY='anon';process.env.SUPABASE_SERVICE_ROLE_KEY='service';process.env.PAYSTACK_SECRET_KEY='sk_test';
const {state,reset,seedUser,seedPurchase}=await import('./payment/stubs/supabase.mjs');
const {POST:verify}=await import('@/app/api/paystack/verify/route');
const {POST:initialize}=await import('@/app/api/paystack/initialize/route');
const {POST:webhook}=await import('@/app/api/paystack/webhook/route');
const {paystackSignature}=await import('@/lib/paystack/signature');
const {verifiedPurchaseAmount}=await import('@/lib/paystack/shared');
const OWNER='11111111-1111-4111-8111-111111111111',OTHER='22222222-2222-4222-8222-222222222222',reference=`whisper_${OWNER}_100_providerfees`;
function setup(){reset();seedUser('owner',OWNER);seedUser('other',OTHER);seedPurchase({reference,user_id:OWNER,coins:100,amount_minor_units:100000})}
const req=(body,token='owner')=>new Request('https://whisper.test/api/paystack',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify(body)});
const tx=(changes={})=>({reference,id:1200,status:'success',amount:101523,fees:1523,currency:'NGN',channel:'bank_transfer',metadata:{coins:99999,user_id:OWNER},customer:{email:'whisper.anonymous.app@gmail.com'},...changes});
const response=data=>new Response(JSON.stringify({status:true,data}));

test('verified ₦1,015.23 including ₦15.23 fee settles exactly 100 coins, with replay and webhook idempotency',async()=>{
 setup();const real=globalThis.fetch;globalThis.fetch=async()=>response(tx());
 try{
  const result=await verify(req({reference}));assert.equal(result.status,200);assert.equal((await result.json()).coins,100);assert.equal(state.wallets.get(OWNER),100);
  const call=state.rpcCalls.find(row=>row.fn==='fulfill_coin_purchase_with_fees');assert.equal(call.args.p_provider_amount_minor_units,101523);assert.equal(call.args.p_provider_fees_minor_units,1523);
  globalThis.fetch=async()=>{throw Error('credited receipt must not depend on a second gateway request')};
  const replay=await verify(req({reference}));assert.equal(replay.status,200);assert.equal((await replay.json()).replay,true);
  const raw=JSON.stringify({event:'charge.success',data:tx()});
  const hook=await webhook(new Request('https://whisper.test/api/paystack/webhook',{method:'POST',headers:{'x-paystack-signature':paystackSignature(raw,'sk_test')},body:raw}));
  assert.equal(hook.status,200);assert.equal(state.wallets.get(OWNER),100);assert.equal(state.credits.length,1);
 }finally{globalThis.fetch=real}
});
test('underpayments and unproven fees are rejected; client fee fields cannot alter verification',async()=>{
 const real=globalThis.fetch;
 try{for(const change of [{amount:99999,fees:0},{fees:undefined},{fees:-1523},{fees:true},{fees:1522},{fees:101523},{amount:101523.5,fees:1523.5}]){
  setup();globalThis.fetch=async()=>response(tx(change));const result=await verify(req({reference,fees:1523,amount:101523}));
  assert.equal(result.status,400,JSON.stringify(change));assert.equal(state.wallets.get(OWNER),0);assert.equal(state.credits.length,0);
 }}finally{globalThis.fetch=real}
 assert.equal(verifiedPurchaseAmount({amount:100000},100000),true);
});
test('foreign owner and invalid webhook signatures cannot credit a fee-inclusive payment',async()=>{
 setup();const real=globalThis.fetch;globalThis.fetch=async()=>{throw Error('owner must be checked first')};
 try{assert.equal((await verify(req({reference},'other'))).status,403);const raw=JSON.stringify({event:'charge.success',data:tx()});assert.equal((await webhook(new Request('https://whisper.test/api/paystack/webhook',{method:'POST',headers:{'x-paystack-signature':'invalid'},body:raw}))).status,401);assert.equal(state.credits.length,0)}finally{globalThis.fetch=real}
});
test('native hosted checkout uses locked price and returns only a validated Paystack HTTPS URL',async()=>{
 reset();seedUser('owner',OWNER);const real=globalThis.fetch;let providerRequest;
 globalThis.fetch=async(url,options)=>{assert.ok(String(url).endsWith('/transaction/initialize'));providerRequest=JSON.parse(options.body);return response({reference:providerRequest.reference,authorization_url:'https://checkout.paystack.com/trusted'})};
 try{const res=await initialize(req({coins:100,region:'ngn',hosted:true,distribution:"direct",amount:1}));assert.equal(res.status,200);const body=await res.json();assert.equal(body.amountKobo,100000);assert.equal(body.authorizationUrl,'https://checkout.paystack.com/trusted');assert.equal(providerRequest.amount,100000);assert.equal(providerRequest.metadata.user_id,OWNER);assert.equal(state.purchases.size,1)}finally{globalThis.fetch=real}
});
test('checkout refuses missing settlement setup or an invalid gateway URL before the user can pay',async()=>{
 const real=globalThis.fetch;
 try{
  reset();seedUser('owner',OWNER);state.rpcError={message:'missing function',code:'PGRST202'};globalThis.fetch=async()=>{throw Error('must not reach gateway')};
  assert.equal((await initialize(req({coins:100,hosted:true,distribution:"direct"}))).status,503);assert.equal(state.purchases.size,0);
  for(const authorization_url of ['http://checkout.paystack.com/a','https://fake-paystack.test/a','https://x@checkout.paystack.com/a']){
   reset();seedUser('owner',OWNER);globalThis.fetch=async(url,options)=>response({reference:JSON.parse(options.body).reference,authorization_url});assert.equal((await initialize(req({coins:100,hosted:true,distribution:"direct"}))).status,503);
  }
 }finally{globalThis.fetch=real}
});
test('provider authentication, rate-limit and unknown-reference errors remain retryable, not failed charges',async()=>{
 const real=globalThis.fetch;
 try{for(const status of [400,401,403,404,429]){setup();globalThis.fetch=async()=>new Response('{}',{status});assert.equal((await verify(req({reference}))).status,503);assert.equal(state.purchases.get(reference).status,'pending');assert.equal(state.credits.length,0)}}finally{globalThis.fetch=real}
});

test('the browser return page is navigation only and ignores claims of successful payment',async()=>{
 setup();const {GET}=await import('@/app/api/paystack/return/route');
 const page=await GET(new Request('https://whisper.test/api/paystack/return?success=true&coins=999999'));
 const html=await page.text();assert.equal(page.status,200);assert.ok(html.includes('whisper://coins'));
 assert.ok(!html.includes('999999'));assert.equal(state.credits.length,0);assert.equal(state.wallets.get(OWNER),0);
 assert.equal(page.headers.get('Cache-Control'),'no-store');
});
test('fee-inclusive historical payments are classified as recoverable against the locked price',async()=>{
 const {buildReconciliationReport}=await import('@/lib/paystack/reconciliation');
 const report=await buildReconciliationReport({from:'2026-11-01T00:00:00Z',to:'2026-12-01T00:00:00Z',ngnPerUsd:1550,
  transactions:[tx()],ledger:[{payment_reference:reference,purchase_user_id:OWNER,purchase_coins:100,purchase_amount_minor_units:100000,purchase_currency:'NGN',purchase_status:'pending',purchase_created_at:'2026-11-23T07:00:00Z',purchase_credited_at:null,credit_user_id:null,credit_coins:null,credit_created_at:null}]});
 assert.equal(report.entries[0].verdict,'recoverable');assert.equal(report.entries[0].coins,100);
});

test('a provider reply for another reference cannot settle the requested purchase',async()=>{
 setup();const real=globalThis.fetch;globalThis.fetch=async()=>response(tx({reference:'different_reference'}));
 try{assert.equal((await verify(req({reference}))).status,503);assert.equal(state.credits.length,0)}finally{globalThis.fetch=real}
});
