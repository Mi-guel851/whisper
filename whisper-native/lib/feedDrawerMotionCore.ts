/**
 * THE DRAWER'S MOTION, AS NUMBERS — no React, no reanimated, so a test can run
 * the decisions.
 *
 * THE TWO MISTAKES THIS FILE EXISTS TO PREVENT
 *
 *  1. The panel used to start moving in an effect: one React commit after the
 *     tap, and that commit re-rendered the entire panel subtree (identity row,
 *     discovery card, the cards, eight rows). On a mid-range Android that is
 *     tens of milliseconds of the panel sitting perfectly still — and then the
 *     three requests the drawer fires on open resolved *during* the slide. The
 *     motion is now retargeted from the store, synchronously, on the tap's own
 *     turn (`lib/feedDrawerMotion.ts`), so nothing about the travel waits for a
 *     render.
 *
 *  2. The travel was the web's `spring.gentle`. A spring leaves rest at zero
 *     velocity — its first 50 ms move a few pixels of a 352pt panel — which is
 *     the other half of "it drags before it slides out". `--ease-out-quint` is
 *     already the site's ease and starts at full speed, so the panel is a third
 *     of the way out in the first frame instead of a tenth of the way out after
 *     five. This is a deliberate divergence from the web drawer's spring, and
 *     the only one: the drag-release springs stay springs, because a finger let
 *     go mid-swipe should carry its own momentum.
 */

/** `--ease-out-quint`, the site's standard ease: fast out, no overshoot. */
export const DRAWER_EASE = [0.22, 1, 0.36, 1] as const;

/** The panel's travel: 220 ms out, 190 ms back in. */
export const DRAWER_ENTER_MS = 220;
export const DRAWER_EXIT_MS = 190;
/** The veil's fade, split per direction and inside the X-drawer band: a
 *  scrim that snaps reads as a flash, one that lags reads as a ghost. The
 *  old single 260 ms fade outran both travels — it was still brightening
 *  40 ms after the panel had landed, and still dimming after the shut. */
export const DRAWER_SCRIM_IN_MS = 220;
export const DRAWER_SCRIM_OUT_MS = 190;
/** What the OS's "reduce motion" gets: a short tween, never a spring. */
export const DRAWER_REDUCED_MS = 140;

export type DrawerMotionPlan = {
  /** Where the panel comes to rest, in points from its open position. */
  x: number;
  /** The veil's opacity: 0 shut, 1 open. */
  scrim: number;
  /** How long the travel takes. */
  duration: number;
  /** How long the veil's fade takes — its own value, its own direction. */
  scrimDuration: number;
};

/**
 * Where a SHUT panel parks while its width is still unknown (before the drawer
 * has measured the window, or after a broken measurement). It used to be 0 —
 * but 0 is the OPEN x, so every shut-with-unknown-width state was a panel
 * standing open, held back only by the `drawerSeated` opacity gate: the
 * "drawer shows itself / refuses to go away" glitch. A shut drawer is now
 * physically off-screen in EVERY state; only a deliberate open brings it to 0.
 * Any distance wider than the widest device (1366pt tablets) does the job.
 */
export const DRAWER_PARK_FAR = 4096;

/** Where the panel rests: flush open, one panel-width off-screen when shut —
 *  and parked far off-screen when shut with no width yet, never at the open x. */
export function drawerRestingX(open: boolean, panelWidth: number): number {
  "worklet";
  if (open) return 0;
  const width = Number.isFinite(panelWidth) ? Math.max(0, panelWidth) : 0;
  return width > 0 ? -width : -DRAWER_PARK_FAR;
}

/** Everything the motion module needs to retarget the panel, for one direction. */
export function planDrawerMotion(
  open: boolean,
  panelWidth: number,
  reducedMotion: boolean
): DrawerMotionPlan {
  "worklet";
  return {
    x: drawerRestingX(open, panelWidth),
    scrim: open ? 1 : 0,
    duration: reducedMotion ? DRAWER_REDUCED_MS : open ? DRAWER_ENTER_MS : DRAWER_EXIT_MS,
    scrimDuration: reducedMotion
      ? DRAWER_REDUCED_MS
      : open
        ? DRAWER_SCRIM_IN_MS
        : DRAWER_SCRIM_OUT_MS,
  };
}


/** Continue from the finger/reversal position rather than replaying a full trip. */
export function drawerTravelDuration(from: number, to: number, width: number, full: number, velocity = 0): number {
  "worklet";
  const distance = Math.abs(to - from);
  if (distance < 0.5) return 1;
  const proportional = full * Math.min(1, distance / Math.max(1, width));
  const momentum = Math.abs(velocity) > 600 ? 1000 * distance / Math.abs(velocity) : full;
  return Math.round(Math.max(70, Math.min(full, proportional, momentum)));
}
