import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStripped, loadStrippedSource } from './helpers/load-stripped.mjs';
import * as bubbleCore from '../lib/bubbleStyleCore.ts';
import * as restoreCore from '../lib/sessionRestoreCore.ts';
const url=name=>new URL(`../lib/${name}.ts`,import.meta.url);
const tick=async()=>{for(let i=0;i<10;i++)await Promise.resolve()};
const deferred=()=>{let resolve;return {promise:new Promise(r=>resolve=r),resolve:v=>resolve(v)}};
function bubbles({sync=new Map(),disk=new Map(),get,failKv=false}={}){
  const api=loadStripped(url('bubblePreference'),{
    '@react-native-async-storage/async-storage':{getItem:get??(async k=>disk.get(k)??null),setItem:async(k,v)=>disk.set(k,v)},
    './storage':{kvGet:k=>sync.get(k)??null,kvSet:(k,v)=>{if(failKv)throw Error('storage failed');sync.set(k,v)}},'./bubbleStyleCore':bubbleCore,
  },['readBubblePreferenceSync','hydrateBubblePreference','saveBubblePreference','bubblePreferenceRevision','subscribeBubblePreference']);return {api,disk,sync};
}
const key=id=>`whisper:bubble-choice:v2:${id}`;
test('canonical durable style wins over a legacy account default; hydration is not a user change',async()=>{
  const h=bubbles({sync:new Map([['whisper-cache:bubble-style:a',JSON.stringify({v:2,data:'aurora'})]]),disk:new Map([[key('a'),JSON.stringify({style:'midnight',at:100})]])});
  // Use an actual paid style from the current catalogue.
  const style=bubbleCore.BUBBLE_STYLES.find(s=>s.key!=='aurora').key;
  h.disk.set(key('a'),JSON.stringify({style,at:100}));
  assert.equal(await h.api.hydrateBubblePreference('a'),style);assert.equal(h.api.bubblePreferenceRevision('a'),0);assert.equal(h.api.readBubblePreferenceSync('a'),style);
});
test('late hydration cannot roll back a confirmed selection; accounts never inherit global colours',async()=>{
  const read=deferred();const h=bubbles({get:()=>read.promise});const style=bubbleCore.BUBBLE_STYLES.find(s=>s.key!=='aurora').key;
  const pending=h.api.hydrateBubblePreference('a');await h.api.saveBubblePreference('a',style);read.resolve('aurora');await pending;
  assert.equal(h.api.readBubblePreferenceSync('a'),style);assert.equal(h.api.readBubblePreferenceSync('b'),null);
  assert.equal(JSON.parse(h.disk.get(key('a'))).style,style);
});
test('a failed native cache write still keeps and durably saves the choice; writes finish in order',async()=>{
  const h=bubbles({failKv:true});const styles=bubbleCore.BUBBLE_STYLES.filter(s=>s.key!=='aurora').map(s=>s.key);
  let updates=0;const stop=h.api.subscribeBubblePreference('a',()=>updates++);
  await Promise.all([h.api.saveBubblePreference('a',styles[0]),h.api.saveBubblePreference('a',styles[1])]);stop();
  assert.equal(h.api.readBubblePreferenceSync('a'),styles[1]);assert.equal(JSON.parse(h.disk.get(key('a'))).style,styles[1]);assert.equal(updates,2);
});
function sessions(primary,mirror){
  const disk=new Map([['whisper:session-mirror:v1',mirror?JSON.stringify(mirror):null]]);const canonical=new Map([['sb-project-auth-token',primary?JSON.stringify(primary):null]]);
  const secure=new Map();
  const api=loadStripped(url('sessionRestore'),{'./localFirst/secureSession':{readSecureSession:async key=>secure.get(key)??null,writeSecureSession:async(key,value)=>secure.set(key,value),deleteSecureSession:async key=>secure.delete(key)},'@react-native-async-storage/async-storage':{getItem:async k=>disk.get(k)??null,setItem:async(k,v)=>disk.set(k,v),removeItem:async k=>disk.delete(k)},'./storage':{kvGetAsync:async()=>null,supabaseStorage:{getItem:async k=>canonical.get(k)??null,setItem:async(k,v)=>canonical.set(k,v),removeItem:async k=>canonical.delete(k)}},'./sessionRestoreCore':restoreCore},['readStoredSession','forgetStoredSession'],{process:{env:{EXPO_PUBLIC_SUPABASE_URL:'https://project.supabase.co'}}});return {api,disk,canonical};
}
const session=(id,expires_at)=>({user:{id},access_token:'a.b.c',refresh_token:`refresh-${expires_at}`,expires_at});
test('canonical auth owner wins over a newer mirror belonging to another account',async()=>{
  const h=sessions(session('a',1),session('b',200));assert.equal((await h.api.readStoredSession()).user.id,'a');
});
test('a newer same-owner mirror repairs canonical storage; sign-out clears both',async()=>{
  const h=sessions(session('a',1),session('a',200));assert.equal((await h.api.readStoredSession()).refresh_token,'refresh-200');
  assert.equal(JSON.parse(h.canonical.get('sb-project-auth-token')).expires_at,200);await h.api.forgetStoredSession();assert.equal(await h.api.readStoredSession(),null);
});
test('auth throttling and service errors keep the session while a genuine rejection remains definitive',()=>{
  const source=readFileSync(new URL('../lib/session.tsx',import.meta.url),'utf8');const start=source.indexOf('function isRetryableAuthFailure');const end=source.indexOf('\n}',start)+2;
  const {isRetryableAuthFailure:retry}=loadStrippedSource(source.slice(start,end),{},['isRetryableAuthFailure']);
  for(const status of [408,429,500,502,503])assert.equal(retry({status}),true);
  assert.equal(retry({name:'AuthRetryableFetchError'}),true);assert.equal(retry({status:400,name:'AuthApiError',message:'Invalid refresh token'}),false);
  assert.doesNotMatch(source,/isInactive\(/);
});
test('profile post identity overrides always use the actual author’s anonymous name',()=>{
  const s=readFileSync(new URL('../screens/profile/ProfileScreen.tsx',import.meta.url),'utf8');const start=s.indexOf('  const identityFor =');const end=s.indexOf('\n  };',start)+5;
  const {identityFor}=loadStrippedSource(s.slice(start,end),{},['identityFor'],{profile:{id:'subject'},resolvedId:null,subjectIdProp:null,mode:'user',selfVerified:false,otherVerified:true,anonNameFor:id=>`anon-${id}`});
  const identity=identityFor({author_id:'subject',is_anonymous:false,author_display_name:'Real Name',author_avatar_url:'real.jpg'});
  assert.equal(identity.displayName,'anon-subject');assert.equal(identity.avatarUrl,null);assert.equal(identity.username,null);assert.equal(identity.verified,true);
  assert.equal(identityFor({author_id:'saved-author'}).displayName,'anon-saved-author');
});
