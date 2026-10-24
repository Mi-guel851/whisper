import { Easing, ReduceMotion, makeMutable, withTiming } from "react-native-reanimated";

import { observeFeedDrawerMotion } from "./feedDrawerStore";
import {
  DRAWER_EASE,
  DRAWER_SCRIM_MS,
  drawerRestingX,
  planDrawerMotion,
} from "./feedDrawerMotionCore";

/**
 * THE ONE PANEL'S TRAVEL, OUTSIDE REACT.
 *
 * The values live here rather than in the drawer component so that the tap can
 * start the motion itself. `openFeedDrawer()` (a plain function called from the
 * feed's header) notifies this module *synchronously*, on the tap's own turn,
 * and only then tells React — so the panel is already moving, on the UI thread,
 * while React is still diffing the drawer's subtree. Before this, the first
 * frame of the animation could not happen until that render, its commit and its
 * effects had all finished, which on a busy thread is exactly the pause the
 * user sees before the drawer slides.
 *
 * The panel is mounted once at the app root and never unmounted (`OverlayLayer`
 * in `components/OverlayHost.tsx`), so one pair of values for the whole process
 * is correct — and it is what makes an interrupted flight resume from where the
 * finger left it instead of snapping.
 *
 * The geometry and the OS's motion preference are pushed in by the component,
 * which is the only place that knows them.
 */

/** The panel's x. 0 is open, `-panelWidth` is shut. It is BORN parked far
 *  off-screen (`drawerRestingX(false, 0)`), not at 0: before the drawer has
 *  measured the window there is no width to shut against, and a first frame
 *  painted at the open x is the drawer standing over the launch screen — the
 *  glitch the `drawerSeated` gate used to cover alone. Now no frame of any
 *  cold start can show the panel unless a tap deliberately travels it to 0. */
export const drawerSlide = makeMutable(drawerRestingX(false, 0));
/** The veil's opacity. */
export const drawerScrim = makeMutable(0);
/**
 * The panel's visibility gate: 0 until the drawer has measured the window and
 * been re-seated shut once, 1 forever after.
 *
 * WHY: the shut x needs the panel's width, and the width only exists once the
 * drawer has measured the window. `drawerSlide` is therefore born parked far
 * off-screen, and this gate is the second lock on the same door: the panel
 * stays invisible until it is provably parked at its REAL width, so no frame
 * of a cold start (slowest of all under the Expo Go bridge) can catch it
 * standing over the launch screen. Motion after that is untouched, because
 * the gate only ever goes 0 → 1.
 */
export const drawerSeated = makeMutable(0);

let panelWidth = 0;
let reducedMotion = false;
let open = false;

/**
 * The panel's width, from the drawer's own measurement of the window.
 *
 * A width change while the drawer is *shut* must re-seat it instantly — that is
 * how a rotation stops leaving a stub of the panel on screen. While it is open
 * the travel is left alone, because the drawer is on screen and a rotation
 * should not re-run its entrance.
 */
export function setDrawerPanelWidth(width: number) {
  const next = Number.isFinite(width) ? Math.max(0, width) : 0;
  if (next === panelWidth) return;
  panelWidth = next;
  if (!open) drawerSlide.value = drawerRestingX(false, panelWidth);
  /* Parked at a real width for the first time: the panel may show. */
  if (next > 0) drawerSeated.value = 1;
}

/** `useReducedMotion()` at the drawer, mirrored here for the next tap. */
export function setDrawerReducedMotion(value: boolean) {
  reducedMotion = value;
}

/** Retarget both values. Called by the store, never by a render. */
export function runDrawerMotion(nextOpen: boolean) {
  open = nextOpen;
  const plan = planDrawerMotion(nextOpen, panelWidth, reducedMotion);
  drawerSlide.value = withTiming(plan.x, {
    duration: plan.duration,
    easing: Easing.bezier(...DRAWER_EASE),
    reduceMotion: ReduceMotion.Never,
  });
  drawerScrim.value = withTiming(plan.scrim, {
    duration: DRAWER_SCRIM_MS,
    easing: Easing.bezier(...DRAWER_EASE),
    reduceMotion: ReduceMotion.Never,
  });
}

/*
 * Registered at import time — the drawer component imports this module, so this
 * runs as soon as the panel exists, long before any tap. The store's own tests
 * import only the store, which is why the notification travels as a
 * subscription rather than as an import of reanimated from the store.
 */
observeFeedDrawerMotion(runDrawerMotion);
