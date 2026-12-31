import { MOTION, MOTION_TIMING } from "./motion";
import { cancelAnimation, ReduceMotion, makeMutable, runOnJS, runOnUI, withSpring, withTiming } from "react-native-reanimated";
import { observeFeedDrawerMotion } from "./feedDrawerStore";
import { drawerRestingX, planDrawerMotion } from "./feedDrawerMotionCore";
import { pauseUiWork, resumeUiWork } from "./uiWork";

export const drawerSlide = makeMutable(drawerRestingX(false, 0));
export const drawerScrim = makeMutable(0);
export const drawerSeated = makeMutable(0);
const target = makeMutable(0);
const version = makeMutable(0);
const animating = makeMutable(false);
let panelWidth = 0;
let reducedMotion = false;
let open = false;
let completionGuard: ReturnType<typeof setTimeout> | null = null;
let requestVersion = 0;
function clearCompletionGuard() {
  if (completionGuard) clearTimeout(completionGuard);
  completionGuard = null;
}
/** Interrupted native animation callbacks must never strand navigation work. */
function guardCompletion(nextOpen: boolean) {
  clearCompletionGuard();
  const request = ++requestVersion;
  completionGuard = setTimeout(() => {
    completionGuard = null;
    if (request !== requestVersion || open !== nextOpen) return;
    runOnUI(settleDrawer)(nextOpen, panelWidth);
    setPhase(nextOpen ? "open" : "closed");
    resumeUiWork("feed-drawer");
  }, 1000);
}
export function stopDrawerAnimation() {
  "worklet";
  version.value += 1; animating.value = false;
  cancelAnimation(drawerSlide); cancelAnimation(drawerScrim);
}
function settleDrawer(nextOpen: boolean, width: number) {
  "worklet";
  stopDrawerAnimation();
  target.value = nextOpen ? 1 : 0;
  drawerSlide.value = drawerRestingX(nextOpen, width);
  drawerScrim.value = nextOpen ? 1 : 0;
}
export type DrawerPhase = "closed" | "opening" | "open" | "dragging" | "closing";
let phase: DrawerPhase = "closed";
const listeners = new Set<() => void>();
function setPhase(next: DrawerPhase, notify = true) {
  if (phase === next) return;
  phase = next; if (notify) for (const listener of listeners) listener();
}
export const drawerMotionPhase = () => phase;
export function subscribeDrawerMotion(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
function completed(ticket: number, nextOpen: boolean) {
  if (version.value !== ticket || nextOpen !== open) return;
  clearCompletionGuard();
  setPhase(nextOpen ? "open" : "closed");
  resumeUiWork("feed-drawer");
}
export function setDrawerPanelWidth(width: number) {
  const next = Number.isFinite(width) ? Math.max(0, width) : 0;
  if (next === panelWidth) return;
  panelWidth = next;
  if (phase === "closed") drawerSlide.value = drawerRestingX(false, panelWidth);
  else if (phase === "open") drawerSlide.value = 0;
  else runOnUI(animateDrawer)(open, panelWidth, reducedMotion);
  if (next > 0) drawerSeated.value = 1;
}
export function setDrawerReducedMotion(value: boolean) { reducedMotion = value; }

/** Starts on the calling thread; gesture release never waits for JS. */
export function animateDrawer(nextOpen: boolean, width: number, reduced: boolean, velocity = 0) {
  "worklet";
  version.value += 1;
  const ticket = version.value;
  target.value = nextOpen ? 1 : 0;
  animating.value = true;
  const plan = planDrawerMotion(nextOpen, width, reduced);
  const done = (finished?: boolean) => {
    "worklet";
    if (!finished || version.value !== ticket) return;
    animating.value = false;
    runOnJS(completed)(ticket, nextOpen);
  };
  drawerSlide.value = reduced
    ? withTiming(plan.x, { ...MOTION_TIMING.instant, reduceMotion: ReduceMotion.Never }, done)
    : withSpring(plan.x, { ...MOTION.spatial.default, velocity }, done);
  drawerScrim.value = reduced ? withTiming(plan.scrim, MOTION_TIMING.fast) : withSpring(plan.scrim, MOTION.effects.default);
}
export function cancelDrawerDrag(width: number, reduced: boolean) {
  "worklet";
  // Android Back or a scrim dismissal may have changed the target while the
  // recognizer was being cancelled. Never reopen a drawer already closing.
  animateDrawer(target.value === 1, width, reduced);
}
export function beginDrawerDrag() {
  clearCompletionGuard(); requestVersion += 1;
  pauseUiWork("feed-drawer", 1500); setPhase("dragging");
}
/** The store calls this before notifying React. An already-started UI gesture
 * close is adopted rather than restarted at a slower, full-length duration. */
function adoptOrAnimate(nextOpen: boolean, width: number, reduced: boolean) {
  "worklet";
  if (animating.value && target.value === (nextOpen ? 1 : 0)) return;
  animateDrawer(nextOpen, width, reduced);
}
export function runDrawerMotion(nextOpen: boolean) {
  open = nextOpen;
  pauseUiWork("feed-drawer", 1500);
  guardCompletion(nextOpen);
  // Enqueue UI motion before the store notifies React. Its visible flip already
  // renders the phase change; no second synchronous subtree render is needed.
  runOnUI(adoptOrAnimate)(nextOpen, panelWidth, reducedMotion);
  setPhase(nextOpen ? "opening" : "closing", false);
}
observeFeedDrawerMotion(runDrawerMotion);
