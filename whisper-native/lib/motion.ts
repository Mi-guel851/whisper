import { ReduceMotion } from "react-native-reanimated";
import { useReducedMotion } from "./reducedMotion";

/**
 * WHISPER MOTION — one scheme for the whole app (Phase A finesse).
 *
 * Material 3 Expressive's motion scheme, expressed in Reanimated physics.
 * M3 publishes each spring as (damping ratio ζ, stiffness k) at mass 1;
 * Reanimated wants (damping c, stiffness k, mass m) with c = 2·ζ·√(k·m).
 * The literals below are that conversion, rounded to 2dp — they are plain
 * frozen constants, so worklets can read them without capturing anything
 * from the JS thread.
 *
 *   spatial  — anything that moves through space (translate/scale/size).
 *              Expressive spatial springs overshoot a little (ζ < 1):
 *              fast ζ0.6/k800, default ζ0.8/k380, slow ζ0.8/k200.
 *   effects  — anything that does not move (opacity, colour, elevation).
 *              Critically damped (ζ1.0, never overshoots, so a colour or
 *              alpha can never pass its target):
 *              fast k3800, default k1600, slow k800.
 *
 * Speed is chosen by the size of the change, not by taste per call site:
 * fast = small/local (press, toggle knob, reaction pop, sheet exit),
 * default = component/screen entrances (sheet, dialog, drawer, tab peek),
 * slow = large-area or ambient travel (screen entrance, page).
 *
 * Reduced motion: spatial travel collapses to a short effects fade
 * (`MOTION_TIMING.reduced`); effects keep their timing. Every spring also
 * carries `reduceMotion: ReduceMotion.System` so Reanimated itself honours
 * the OS setting even where a call site forgets to check. The existing
 * preference source is `lib/reducedMotion.ts` (one shared AccessibilityInfo
 * listener, defaults to reduced until the OS answers — first frames never
 * travel before the preference is known).
 *
 * Continuous loaders, recording meters, clocks and other periodic motion
 * are NOT scheme motion; they keep their own timed loops.
 */

export type MotionSpeed = "fast" | "default" | "slow";
export type MotionKind = "spatial" | "effects";

/** The M3 source values, kept for audits/tests: c must equal 2·ζ·√k. */
export const MOTION_SCHEME_META = {
  spatial: {
    fast: { dampingRatio: 0.6, stiffness: 800 },
    default: { dampingRatio: 0.8, stiffness: 380 },
    slow: { dampingRatio: 0.8, stiffness: 200 },
  },
  effects: {
    fast: { dampingRatio: 1, stiffness: 3800 },
    default: { dampingRatio: 1, stiffness: 1600 },
    slow: { dampingRatio: 1, stiffness: 800 },
  },
} as const;

/* Reanimated 4 finishes a spring on normalized energy; the threshold keeps
   an imperceptible settle tail from holding a modal window (and its exit
   guard timers) hostage. The legacy rest fields stay for RN Animated
   compatibility (AuthButton spreads a preset into Animated.spring). */
const settle = {
  energyThreshold: 0.006,
  mass: 1,
  overshootClamping: false,
  restDisplacementThreshold: 0.01,
  restSpeedThreshold: 0.01,
  reduceMotion: ReduceMotion.System,
} as const;

export const MOTION = {
  spatial: {
    /** Presses, toggle knob, reaction pop, exits, gesture settle. ζ0.6 k800. */
    fast: { ...settle, damping: 33.94, stiffness: 800 },
    /** Sheets, dialogs, drawer, tab peek, chat panels. ζ0.8 k380. */
    default: { ...settle, damping: 31.18, stiffness: 380 },
    /** Screen/page entrances and other large-area travel. ζ0.8 k200. */
    slow: { ...settle, damping: 22.63, stiffness: 200 },
  },
  effects: {
    /** Pressed state layer, scrim, small fades. ζ1.0 k3800. */
    fast: { ...settle, damping: 123.29, stiffness: 3800 },
    /** Theme crossfade, toggle track colour, drawer scrim. ζ1.0 k1600. */
    default: { ...settle, damping: 80, stiffness: 1600 },
    /** Ambient/large-area fades. ζ1.0 k800. */
    slow: { ...settle, damping: 56.57, stiffness: 800 },
  },
} as const;

export type MotionSpring = (typeof MOTION)[MotionKind][MotionSpeed];

/**
 * Effects/opacity timing tokens — for the places a timed fade is the right
 * tool (scrim, pressed overlay, disabled dim) and for reduced motion.
 * Duration-only on purpose: no easing function is captured, so the tokens
 * stay worklet-safe plain data and Reanimated's default curve applies.
 */
export const MOTION_TIMING = {
  instant: { duration: 0 },
  /** Reduced-motion substitute for spatial travel: a brief fade, no travel. */
  reduced: { duration: 70 },
  fast: { duration: 120 },
  default: { duration: 200 },
  slow: { duration: 320 },
} as const;

export type MotionTiming = (typeof MOTION_TIMING)[keyof typeof MOTION_TIMING];

/** Back-compat name for the reduced-motion fade duration. */
export const MOTION_OPACITY_MS = MOTION_TIMING.reduced.duration;

/** How far things travel, in one place (unchanged from the spring era). */
export const MOTION_DISTANCE = {
  press: 0.94,
  tabPress: 0.88,
  tabPeak: 1.08,
  likePeak: 1.3,
  likeRotation: 8,
  modal: 0.86,
  focus: 1.01,
  rise: 16,
  stagger: 55,
} as const;

/**
 * Resolve one animation under the reduced-motion preference.
 *
 * Spatial motion becomes the reduced fade; effects motion is unchanged
 * (fading is the accessible substitute, not something to remove). Returns a
 * discriminated descriptor so call sites stay explicit about which
 * Reanimated primitive runs — and so the decision is unit-testable without
 * a UI thread.
 */
export function resolveMotion(
  kind: MotionKind,
  speed: MotionSpeed,
  reduced: boolean
): { kind: "spring"; config: MotionSpring } | { kind: "timing"; config: MotionTiming } {
  if (reduced && kind === "spatial") return { kind: "timing", config: MOTION_TIMING.reduced };
  return { kind: "spring", config: MOTION[kind][speed] };
}

/** The spring for a kind/speed, or the reduced fade config when reduced. */
export function motionSpring(kind: MotionKind, speed: MotionSpeed): MotionSpring {
  return MOTION[kind][speed];
}

/**
 * Hook form, backed by the shared reduced-motion store. Returns the
 * preference plus a resolver bound to it, so a component writes
 * `motion.resolve("spatial", "default")` instead of re-deriving the rule.
 */
export function useMotion() {
  const reduced = useReducedMotion();
  return {
    reduced,
    resolve: (kind: MotionKind, speed: MotionSpeed) => resolveMotion(kind, speed, reduced),
    spatial: (speed: MotionSpeed) => resolveMotion("spatial", speed, reduced),
    effects: (speed: MotionSpeed) => resolveMotion("effects", speed, reduced),
  };
}
