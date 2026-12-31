/**
 * WHISPER NATIVE — Interactive swipe-back policy
 *
 * THE TWO GESTURE LAYERS (why this file exists)
 *
 * iOS gets a true finger-following pop from the platform: PUSH_TRANSITION in
 * lib/transitions.ts enables the native-stack interactive gesture
 * (edge-only, `animationMatchesGesture`), and UIKit drives both screens.
 *
 * Android's classic native stack has NO swipe gesture of its own —
 * `gestureEnabled` is iOS-only in react-native-screens, and the Android
 * predictive-back progress API (`handleOnBackProgressed`) is not implemented
 * by the classic ScreenStack Whisper ships (Expo tracks the fix for
 * react-native-screens v5; v4 will not get it). Phase B turns the system
 * predictive animation ON anyway (app.json `predictiveBackGestureEnabled`
 * + plugins/withWhisperAndroid.js set `android:enableOnBackInvokedCallback=
 * "true"`): Android plays its default window preview and dispatches the
 * committed gesture through RN 0.86's always-enabled OnBackPressedCallback
 * into JS `hardwareBackPress`, so every handler below keeps its say. This
 * reverses the earlier pin-off (expo/expo#39092, older RN) and is native-
 * build gated, NOT device verified — it rides the biometric store build
 * and needs back-gesture QA on Android 13–16 before it is called done.
 * The coalescing lock below is what keeps the system gesture and the JS
 * edge pan from ever popping two screens for one physical back.
 *
 * The finger-following gesture on Android is `components/SwipeBackScreen.tsx`:
 * a GestureHandler edge pan (left 28dp strip, mirrored in RTL) that translates
 * the current screen on the UI thread and hands off to `router.back()` past
 * the thresholds below. This file is the pure policy both that component and
 * the tests share — thresholds, route eligibility and the back-coalescing
 * lock — with no React Native imports so node tests can exercise it directly.
 */

/** Gesture tuning. Distances are dp, velocities dp/second. */
export const SWIPE_BACK = {
  /** Width of the screen edge that owns the back gesture. Touches starting
   *  beyond this strip fail the pan at touch-down, so carousels, filter
   *  rails, the feed drawer and bubble reactions keep every touch that does
   *  not start at the edge. */
  edgeWidth: 28,
  /** Back-direction travel before the pan activates and starts owning the
   *  touch. Below this, taps and pressables at the edge still behave. */
  activationOffset: 10,
  /** Vertical dominance (either way) fails the pan so vertical scrolling —
   *  feeds, chat history, sheets — always keeps a mostly-vertical drag,
   *  even one that starts inside the edge strip. */
  failOffsetY: 14,
  /** A slow drag completes once it covers this fraction of the screen width
   *  (the iOS/Facebook-style "about a third" rule). */
  completeDistanceRatio: 0.32,
  /** A flick completes when the release point projected forward by
   *  `projectionTime` seconds of velocity crosses this fraction of the
   *  width — but never from less than `minFlickDistance` of real travel, so
   *  a twitchy 10dp nudge at high velocity cannot pop the screen. */
  completeProjectionRatio: 0.5,
  projectionTime: 0.18,
  minFlickDistance: 48,
  /** Past one full width the screen resists (rubber-band) instead of
   *  following the finger off-screen, capped so the overshoot stays subtle. */
  rubberBand: 0.35,
  overshootCap: 24,
} as const;

/**
 * Whether a released drag should complete the back navigation.
 * `distance` and `velocity` are signed along the back direction (positive =
 * finger moving toward the previous screen), so RTL callers pass mirrored
 * values and this stays direction-agnostic.
 */
export function shouldCompleteSwipeBack({
  distance,
  velocity,
  width,
}: {
  distance: number;
  velocity: number;
  width: number;
}): boolean {
  if (!(width > 0) || !(distance > 0)) return false;
  if (distance >= width * SWIPE_BACK.completeDistanceRatio) return true;
  if (distance < SWIPE_BACK.minFlickDistance) return false;
  const projected = distance + Math.max(0, velocity) * SWIPE_BACK.projectionTime;
  return projected >= width * SWIPE_BACK.completeProjectionRatio;
}

/**
 * Distance the screen may follow the finger: 1:1 up to the full width, then
 * rubber-banded travel. Negative input (finger pushed back past the edge)
 * clamps to 0 — the current screen never slides in from the opposite side.
 */
export function clampSwipeDistance(distance: number, width: number): number {
  const travel = Math.max(0, distance);
  if (!(width > 0) || travel <= width) return travel;
  return Math.min(
    width + SWIPE_BACK.overshootCap,
    width + (travel - width) * SWIPE_BACK.rubberBand,
  );
}

/**
 * Routes that must never be swiped back, mirroring the transitions that set
 * `gestureEnabled: false` for them (lib/transitions.ts + app/_layout.tsx):
 * stack roots and the tab shell have no parent to reveal, auth/protected
 * screens are gates, an in-progress call must not be dismissible by a stray
 * edge drag, the forced password-change gate re-asserts itself on any exit,
 * and the composer guards unsaved writing behind its own discard prompt
 * (hardware back keeps today's behaviour there; a casual swipe must not
 * become a second, guard-less exit).
 */
const SWIPE_BACK_EXCLUDED_ROUTES = new Set([
  "(tabs)",
  "(auth)",
  "index",
  "complete-profile",
  "banned",
  "setup",
  "onboarding",
  "change-password",
  "call",
  "call/[conversationId]",
  "create-whisper",
  "picker-test",
]);

export function isSwipeBackRoute(routeName: string | undefined | null): boolean {
  return Boolean(routeName) && !SWIPE_BACK_EXCLUDED_ROUTES.has(String(routeName));
}

/* ------------------------------------------------------------------ */
/* BACK COALESCING                                                     */
/*                                                                     */
/* One physical back must pop exactly one screen. On Android the       */
/* system edge gesture can still deliver a legacy back press while    */
/* the JS edge pan is completing (and vice versa), so the two paths   */
/* share a short lock: whichever pops first claims the window and     */
/* the echo is swallowed by the other. The window (700ms) is far      */
/* below the double-press-to-exit window at the root (2s), and only   */
/* real pops claim it — a root-level press that only shows the exit   */
/* toast never locks the next press out.                              */
/* ------------------------------------------------------------------ */

export const SWIPE_BACK_COALESCE_MS = 700;

let lastProgrammaticBackAt = Number.NEGATIVE_INFINITY;

/** Claim the pop for a swipe-back completion. False when a back already
 *  popped inside the coalesce window — the caller must not pop again. */
export function claimSwipeBack(now: number = Date.now()): boolean {
  if (now - lastProgrammaticBackAt < SWIPE_BACK_COALESCE_MS) return false;
  lastProgrammaticBackAt = now;
  return true;
}

/** Record that a programmatic (hardware/system) back just popped. */
export function noteProgrammaticBack(now: number = Date.now()): void {
  lastProgrammaticBackAt = now;
}

/** True while a just-claimed pop should swallow its echo. */
export function isBackCoalescing(now: number = Date.now()): boolean {
  return now - lastProgrammaticBackAt < SWIPE_BACK_COALESCE_MS;
}
