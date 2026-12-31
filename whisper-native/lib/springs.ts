import { MOTION, MOTION_DISTANCE, MOTION_OPACITY_MS } from "./motion";

/**
 * Compatibility shim over the one motion scheme (`lib/motion.ts`).
 *
 * Core surfaces name scheme tokens directly (`MOTION.spatial.default`).
 * The remaining legacy call sites still say `SPRINGS.snappy` etc.; mapping
 * those names onto scheme springs puts every one of them on the same
 * Material 3 Expressive physics without a blind rewrite of every file.
 * New code must use `lib/motion.ts` — do not add names here.
 *
 *   snappy / bouncy / gesture → spatial.fast    (press, pop, gesture settle)
 *   sheet / smooth / popup / morph / gentle → spatial.default
 *                               (entrances, drawer, toast, poll, burst)
 */
export const SPRINGS = {
  snappy: MOTION.spatial.fast,
  sheet: MOTION.spatial.default,
  gentle: MOTION.spatial.default,
  morph: MOTION.spatial.default,
  popup: MOTION.spatial.default,
  smooth: MOTION.spatial.default,
  bouncy: MOTION.spatial.fast,
  gesture: MOTION.spatial.fast,
} as const;

export { MOTION_DISTANCE, MOTION_OPACITY_MS };
