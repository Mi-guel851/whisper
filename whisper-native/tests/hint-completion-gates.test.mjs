import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStrippedSource } from './helpers/load-stripped.mjs';
const tick=async()=>{for(let i=0;i<20;i++)await Promise.resolve()};
const ceremony=readFileSync(new URL('../components/hint/HintUnlockCeremony.tsx',import.meta.url),'utf8');
function animationHarness(reduced=false){
  const effects=[],animations=[],shares=[],changes=[];let appChange,prepared=0,revealed=0;
  const app={currentState:'active',addEventListener:(_,cb)=>{appChange=cb;return{remove(){}}}};
  const shared=initial=>{let current=initial,animation=null;const value={get value(){return current},set value(next){if(next?.done){animation=next;animations.push({value,animation:next})}else current=next},cancel(){const a=animation;animation=null;a?.done(false)},complete(){const a=animation;animation=null;if(a){current=a.target;a.done(true)}}};shares.push(value);return value};
  const start=ceremony.indexOf('export function HintUnlockCeremony');const end=ceremony.indexOf('  return <MotionPresence>',start);
  const code=ceremony.slice(start,end)+'return { backendRef, progress, burst, generation, preparationComplete, openingComplete };\n}';
  const {HintUnlockCeremony:component}=loadStrippedSource(code,{},['HintUnlockCeremony'],{
    React:{},useEffect:fn=>effects.push(fn),useMemo:fn=>fn(),useRef:value=>({current:value}),useState:value=>[value,next=>changes.push(next)],useReducedMotion:()=>reduced,useSharedValue:shared,
    useStyles:()=>({}),makeStyles:()=>({}),AppState:app,CEREMONY_TOTAL_MS:30000,CEREMONY_HOLD_AT_MS:21000,CEREMONY_REDUCED_MS:1200,
    useAnimatedReaction:()=>{},ceremonyMessageAt:()=>"Preparing…",useAnimatedStyle:()=>({}),withTiming:(target,options,done)=>({target,options,done}),withRepeat:()=>0,withSequence:()=>0,
    ReduceMotion:{Never:"never"},cancelAnimation:value=>value.cancel(),runOnJS:fn=>fn,Easing:{linear:0,cubic:0,out:()=>0},vibrate:()=>{},ceremonyPhaseAt:()=>({id:'prepare'}),makePieces:()=>[],setInterval:()=>1,clearInterval:()=>{},
  });
  const state=component({visible:true,backend:'preparing',onPrepared:()=>prepared++,onReveal:()=>revealed++});const cleanup=effects[0]();effects[1]();
  return {state,animations,cleanup,counts:()=>({prepared,revealed}),background(){app.currentState='background';appChange('background')},foreground(){app.currentState='active';appChange('active')}};
}
test('unlock preparation and final reveal require actual animation completion, once each',()=>{
  const h=animationHarness();assert.equal(h.counts().prepared,0);h.state.progress.complete();assert.equal(h.counts().prepared,1);
  h.state.preparationComplete(h.state.generation.current);assert.equal(h.counts().prepared,1);
  h.state.backendRef.current='success';h.foreground();assert.equal(h.counts().revealed,0);h.state.burst.complete();assert.equal(h.counts().revealed,1);
  h.state.openingComplete(h.state.generation.current);assert.equal(h.counts().revealed,1);h.cleanup();
});
test('background cancels completion and resumes the remaining animation; closing invalidates stale callbacks',()=>{
  const h=animationHarness();h.state.progress.value=.5;h.background();assert.equal(h.counts().prepared,0);h.foreground();
  assert.equal(h.animations.at(-1).animation.options.duration,15000);
  const stale=h.state.generation.current;h.cleanup();h.state.preparationComplete(stale);assert.equal(h.counts().prepared,0);
});
test('reduced motion still completes a finite preparation and opening rather than revealing immediately',()=>{
  const h=animationHarness(true);assert.equal(h.animations.at(-1).animation.options.duration,1200);assert.equal(h.counts().prepared,0);
  h.state.progress.complete();h.state.backendRef.current='success';h.foreground();assert.equal(h.animations.at(-1).animation.options.duration,200);assert.equal(h.counts().revealed,0);h.cleanup();
});
const screen=readFileSync(new URL('../app/(tabs)/notifications.tsx',import.meta.url),'utf8');
function controllerHarness(){
  const hintRun={current:null},effects=[],calls=[],published=[],hints=[],owner={current:'me'};let finish;
  const start=screen.indexOf('  const [ceremony, setCeremony]');const end=screen.indexOf('\n  /**',screen.indexOf('  const unlockHintFor =',start));
  const code=screen.slice(start,end);
  const api=loadStrippedSource(code,{},['unlockHintFor','prepareUnlock','revealUnlock','closeCeremony','hintOwner'],{
    userId:'me',hintRun,useState:value=>[value,()=>{}],useRef:value=>({current:value}),useEffect:fn=>effects.push(fn),setUnlockingHintId:()=>{},unlockingHintId:null,
    hintUnlocks:new Set(),hintAvailability:{m:true},isOnline:()=>true,showToast:()=>{},refreshBadges:()=>{},safeErrorMessage:(_,fallback)=>fallback,
    unlockHint:id=>{calls.push(id);return new Promise(resolve=>finish=resolve)},fetchHints:async()=>[{message_id:'m',hint:'secret'}],
    unlocksRef:{current:[]},hintsRef:{current:[]},setUnlocksTracked:ids=>published.push(ids),setHintsTracked:rows=>hints.push(rows),
  });
  return {api,hintRun,calls,published,hints,finish:()=>finish({balance:25})};
}
test('tapping starts preparation without charging; hints remain staged until opening completes',async()=>{
  const h=controllerHarness();await h.api.unlockHintFor('m');assert.equal(h.calls.length,0);assert.equal(h.hintRun.current.backend,'preparing');
  h.api.prepareUnlock();h.api.prepareUnlock();assert.equal(h.calls.length,1);h.api.revealUnlock();assert.equal(h.published.length,0);
  h.finish();await tick();assert.equal(h.hintRun.current.backend,'success');assert.equal(h.published.length,0);assert.equal(h.hints.length,0);
  h.api.revealUnlock();h.api.revealUnlock();assert.equal(h.published.length,1);assert.equal(h.hints[0][0].hint,'secret');
});
test('cancelling preparation never charges and a late response cannot reveal to the next account',async()=>{
  const h=controllerHarness();await h.api.unlockHintFor('m');h.api.closeCeremony();h.api.prepareUnlock();assert.equal(h.calls.length,0);
  await h.api.unlockHintFor('m');h.api.prepareUnlock();h.api.hintOwner.current='another';h.finish();await tick();h.api.revealUnlock();assert.equal(h.published.length,0);
});
test('ordinary activity refresh cannot expose a staged hint or cache it before completion',()=>{
  assert.match(screen,/incoming\.filter\(id => !run \|\| run.presented \|\| id !== run.messageId\)/);
  assert.match(screen,/incoming\.filter\(row => !run \|\| run.presented \|\| row.message_id !== run.messageId\)/);
  assert.match(screen,/hints: hintsRef.current/);
});
