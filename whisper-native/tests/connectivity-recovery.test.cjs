const test=require('node:test');const assert=require('node:assert/strict');const path=require('node:path');
const load=require('./helpers/load-tsx.cjs');
function fixture(native=true){
 let emit=()=>{},stops=0,removed=0,starts=0;
 const bridge={start(){starts++},stop(){stops++},refresh(){},addListener(){},removeListeners(){}};
 class Emitter {addListener(name,fn){assert.equal(name,'WhisperConnectivityChanged');emit=fn;return{remove(){removed++}};}}
 const api=load(path.join(__dirname,'../lib/net.ts'),{
  react:{},'react-native':{AppState:{currentState:'active',addEventListener(){return{remove(){}}}},NativeModules:native?{WhisperConnectivity:bridge}:{},NativeEventEmitter:Emitter},
 });
 return {api,emit:e=>emit(e),counts:()=>({stops,removed,starts})};
}
test('validated Android connectivity clears offline immediately and resumes registered work once',()=>{
 const f=fixture();const stop=f.api.startNetworkMonitor();let resumed=0;f.api.onReconnect(()=>resumed++);
 f.emit({connected:false,validated:false});assert.equal(f.api.getNetworkState(),'offline');
 f.emit({connected:true,validated:true});assert.equal(f.api.isOnline(),true);assert.equal(resumed,1);
 f.api.reportUnreachable(new TypeError('Network request failed'));assert.equal(f.api.isOnline(),true,'a stale backend failure cannot overrule native validation');
 f.emit({connected:true,validated:true});assert.equal(resumed,1);
 stop();assert.deepEqual(f.counts(),{starts:1,stops:1,removed:1});
});
test('a delayed failed request cannot overwrite newer reachability evidence',async()=>{
 const {api}=fixture(false);let reject;
 const work=api.withReachability(()=>new Promise((resolve,fail)=>{reject=fail}));
 api.reportReachable();reject(new TypeError('Network request failed'));
 await assert.rejects(work);assert.equal(api.getNetworkState(),'online');
});
test('a genuine native disconnect wins over a delayed successful request',()=>{
 const f=fixture();const stop=f.api.startNetworkMonitor();
 f.emit({connected:false,validated:false});f.api.reportReachable();
 assert.equal(f.api.getNetworkState(),'offline');stop();
});
test('ordinary programming TypeErrors do not classify the phone as disconnected',()=>{
 const {api}=fixture(false);
 assert.equal(api.isTransportError(new TypeError('Cannot read properties of undefined')),false);
 assert.equal(api.isTransportError(new TypeError('Network request failed')),true);
});
test('one failed state observer cannot block reconnect recovery for other consumers',()=>{
 const f=fixture(),stop=f.api.startNetworkMonitor();let updates=0,resumed=0;
 const remove=f.api.subscribeNetwork(()=>{throw Error('unavailable screen')});
 f.api.subscribeNetwork(()=>updates++);f.api.onReconnect(()=>resumed++);
 f.emit({connected:false,validated:false});f.emit({connected:true,validated:true});
 remove();assert.equal(f.api.isOnline(),true);assert.ok(updates>=2);assert.equal(resumed,1);stop();
});
