import test from 'node:test';
import assert from 'node:assert/strict';
import { loadStripped } from './helpers/load-stripped.mjs';
import * as core from '../lib/feedDrawerMotionCore.ts';
const url=n=>new URL(`../lib/${n}.ts`,import.meta.url);
function workHarness(){
  const pending=new Set(),timers=new Set();
  const api=loadStripped(url('uiWork'),{'./idleTask':{scheduleIdleTask:fn=>{pending.add(fn);return{cancel:()=>pending.delete(fn)}}}},['pauseUiWork','resumeUiWork','scheduleUiWork','isUiWorkPaused','screenWorkListeners','setUiWorkAppState','jobs'],{setTimeout:fn=>{timers.add(fn);return fn},clearTimeout:fn=>timers.delete(fn)});
  return{api,flush(){const fn=pending.values().next().value;if(fn){pending.delete(fn);fn()}},watchdogs(){for(const fn of [...timers]){timers.delete(fn);fn()}},pending,timers};
}
test('native push/pop work waits for all transitions and a separate idle slot per job',()=>{
  const h=workHarness(),seen=[];h.api.screenWorkListeners.transitionStart({target:'feed'});h.api.screenWorkListeners.transitionStart({target:'other'});
  h.api.scheduleUiWork(()=>seen.push('a'));h.api.scheduleUiWork(()=>seen.push('b'));h.flush();assert.equal(seen.length,0);
  h.api.screenWorkListeners.transitionEnd({target:'feed'});h.flush();assert.equal(seen.length,0);
  h.api.screenWorkListeners.transitionEnd({target:'other'});h.flush();assert.equal(seen.join(','),'a');h.flush();assert.equal(seen.join(','),'a,b');
});
test('a cancelled pop releases its hold; work cancelled on blur never runs',()=>{
  const h=workHarness();let ran=0;h.api.screenWorkListeners.transitionStart({target:'feed'});
  const job=h.api.scheduleUiWork(()=>ran++);job.cancel();h.api.screenWorkListeners.gestureCancel({target:'feed'});h.flush();assert.equal(ran,0);assert.equal(h.api.jobs.size,0);
});
test('starting motion cancels an already queued idle slot and rechecks before running it',()=>{
  const h=workHarness();let ran=0;h.api.scheduleUiWork(()=>ran++);h.api.pauseUiWork('drawer',0);h.flush();assert.equal(ran,0);
  h.watchdogs();assert.equal(h.api.isUiWorkPaused(),true);h.api.resumeUiWork('drawer');h.flush();assert.equal(ran,1);
});
test('a missing native completion cannot strand work; cancelled focus jobs stay bounded through 1000 transitions',()=>{
  const h=workHarness();let ran=0;for(let i=0;i<1000;i++){h.api.pauseUiWork('route');const job=h.api.scheduleUiWork(()=>ran++);job.cancel()}
  assert.equal(h.api.jobs.size,0);assert.equal(h.timers.size,1);h.watchdogs();assert.equal(h.api.isUiWorkPaused(),false);h.flush();assert.equal(ran,0);
});
function drawerHarness(){
  const shares=[],animations=[],js=[],paused=new Set();let observe;
  const makeMutable=initial=>{let value=initial,animation;const s={get value(){return value},set value(next){if(next?.timing){animation=next;animations.push({shared:s,...next})}else value=next},complete(){const next=animation;animation=null;if(next){value=next.target;next.done?.(true)}},cancel(){const next=animation;animation=null;next?.done?.(false)}};shares.push(s);return s};
  const api=loadStripped(url('feedDrawerMotion'),{
    'react-native-reanimated':{cancelAnimation:s=>s.cancel(),Easing:{bezier:()=>0},ReduceMotion:{Never:'never'},makeMutable,runOnUI:fn=>fn,runOnJS:fn=>(...args)=>js.push(()=>fn(...args)),withSpring:(target,config,done)=>({timing:true,target,config,done}),withTiming:(target,config,done)=>({timing:true,target,config,done})},
    './motion':{MOTION:{spatial:{default:{damping:31.18,stiffness:380}},effects:{default:{damping:80,stiffness:1600}}},MOTION_TIMING:{instant:{duration:0},fast:{duration:120}}},
    './feedDrawerStore':{observeFeedDrawerMotion:fn=>observe=fn},'./feedDrawerMotionCore':core,'./uiWork':{pauseUiWork:key=>paused.add(key),resumeUiWork:key=>paused.delete(key)},
  },['drawerSlide','drawerScrim','drawerMotionPhase','setDrawerPanelWidth','runDrawerMotion','animateDrawer','stopDrawerAnimation','beginDrawerDrag','cancelDrawerDrag']);
  api.setDrawerPanelWidth(352);return{api,animations,shares,paused,flush(){while(js.length)js.shift()()},observe};
}
test('gesture close starts without a JS round-trip and JS adopts it without restarting its duration',()=>{
  const h=drawerHarness();h.api.runDrawerMotion(true);h.api.drawerSlide.complete();h.flush();assert.equal(h.api.drawerMotionPhase(),'open');
  h.api.stopDrawerAnimation();h.api.beginDrawerDrag();h.api.drawerSlide.value=-160;h.api.drawerScrim.value=.55;
  h.api.animateDrawer(false,352,false,-900);const count=h.animations.length;
  assert.equal(h.animations.at(-2).target,-352);assert.equal(h.animations.at(-2).config.velocity,-900); assert.equal(h.animations.at(-2).config.stiffness,380);
  h.api.runDrawerMotion(false);assert.equal(h.animations.length,count);assert.equal(h.api.drawerMotionPhase(),'closing');
  assert.equal(h.paused.size,1);h.api.drawerSlide.complete();assert.equal(h.api.drawerMotionPhase(),'closing');h.flush();assert.equal(h.api.drawerMotionPhase(),'closed');assert.equal(h.paused.size,0);
});
test('cancelled swipe returns fully open; stale completion cannot hide a reopened drawer',()=>{
  const h=drawerHarness();h.api.runDrawerMotion(true);const stale=h.animations.at(-2);h.api.stopDrawerAnimation();h.api.beginDrawerDrag();h.api.drawerSlide.value=-100;
  h.api.animateDrawer(true,352,false);stale.done(true);h.flush();assert.equal(h.api.drawerMotionPhase(),'dragging');
  h.api.drawerSlide.complete();h.flush();assert.equal(h.api.drawerMotionPhase(),'open');assert.equal(h.api.drawerSlide.value,0);assert.equal(h.paused.size,0);
});
test('fast open/close reversals settle at exactly one target and reduced motion remains finite',()=>{
  const h=drawerHarness();for(let i=0;i<1000;i++)h.api.runDrawerMotion(i%2===0);
  h.api.drawerSlide.complete();h.flush();assert.equal(h.api.drawerMotionPhase(),'closed');assert.equal(h.api.drawerSlide.value,-352);assert.equal(h.paused.size,0);
  assert.equal(core.drawerTravelDuration(-352,0,352,140),140);assert.equal(core.drawerTravelDuration(0,0,352,190),1);
});

test('cancellation after Android Back keeps the closed target instead of reopening',()=>{
  const h=drawerHarness();h.api.runDrawerMotion(true);h.api.drawerSlide.complete();h.flush();
  h.api.stopDrawerAnimation();h.api.beginDrawerDrag();h.api.drawerSlide.value=-80;
  h.api.runDrawerMotion(false);h.api.cancelDrawerDrag(352,false);h.api.drawerSlide.complete();h.flush();
  assert.equal(h.api.drawerMotionPhase(),'closed');assert.equal(h.api.drawerSlide.value,-352);assert.equal(h.paused.size,0);
});

test('nonurgent jobs stay paused in the background even after navigation completes',()=>{
  const h=workHarness();let ran=0;h.api.setUiWorkAppState('background');h.api.screenWorkListeners.transitionStart({target:'feed'});
  h.api.scheduleUiWork(()=>ran++);h.api.screenWorkListeners.transitionEnd({target:'feed'});h.watchdogs();h.flush();assert.equal(ran,0);
  h.api.setUiWorkAppState('active');h.flush();assert.equal(ran,1);
});
