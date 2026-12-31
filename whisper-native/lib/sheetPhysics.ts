/**
 * SHEET RELEASE PHYSICS — one decision for every draggable sheet surface.
 *
 * Whisper has exactly two sheet surfaces (components/Sheet.tsx routes to
 * them): `NativeSheet` for bottom sheets and `MorphSheet` for centred
 * dialogs. Only the bottom sheet is draggable, so this is its release
 * policy — plus the same numbers for the swipe-down modal dismissal, which
 * is a sheet wearing a screen's clothes. Keeping the decision pure and
 * shared is what makes the physics consistent instead of per-surface taste.
 *
 * VELOCITY INHERITANCE
 *
 * A release hands the finger's velocity to the spring (`velocity` in the
 * Reanimated config). Without it a fast flick that dismisses restarts from
 * rest — the panel visibly stalls for a frame, then accelerates — and a
 * drag released while still moving down toward the seat springs back as if
 * the finger had been still. The plan therefore always carries a clamped
 * velocity: clamped because a wild recogniser spike (multi-touch, a
 * cancelled gesture reporting a huge final velocity) must not launch the
 * panel through the floor or the ceiling.
 *
 * The thresholds are the ones NativeSheet already shipped (a third of the
 * panel, or a 900dp/s flick), with the projection rule the swipe-back and
 * tab-swipe gestures already use: a release whose projected travel crosses
 * the distance threshold dismisses even if the finger itself stopped short.
 * That only ever makes a deliberate downward throw dismiss — upward or
 * still releases settle, exactly as before.
 */

/** Fraction of the panel height a drag must cover to dismiss. */
export const SHEET_DISMISS_RATIO = 0.32;
/** A flick faster than this (dp/s, downward) dismisses from any distance. */
export const SHEET_FLICK_VELOCITY = 900;
/** Seconds of release velocity projected into the dismiss decision. */
export const SHEET_PROJECTION_TIME = 0.18;
/** Inherited velocity is clamped to this magnitude (dp/s). */
export const SHEET_MAX_VELOCITY = 4000;

export type SheetReleasePlan = {
  action: "dismiss" | "settle";
  /** Velocity to seed the spring with, dp/s, signed downward-positive. */
  velocity: number;
};

export function clampSheetVelocity(velocityY: number): number {
  "worklet";
  if (!Number.isFinite(velocityY)) return 0;
  return Math.max(-SHEET_MAX_VELOCITY, Math.min(SHEET_MAX_VELOCITY, velocityY));
}

/**
 * Decide a sheet drag release. `drag` is how far down the panel sits from
 * its seat (dp, >= 0), `height` the panel height, `velocityY` the finger's
 * release velocity (dp/s, downward-positive).
 */
export function planSheetRelease({
  drag,
  height,
  velocityY,
}: {
  drag: number;
  height: number;
  velocityY: number;
}): SheetReleasePlan {
  "worklet";
  const velocity = clampSheetVelocity(velocityY);
  if (!(height > 0) || !(drag > 0)) {
    // No measured panel or no travel: never dismiss on a guess. A pure
    // flick with zero recorded drag is a recogniser artefact, not intent.
    return { action: "settle", velocity };
  }
  const threshold = height * SHEET_DISMISS_RATIO;
  const projected = drag + Math.max(0, velocity) * SHEET_PROJECTION_TIME;
  const dismiss = drag > threshold || velocity > SHEET_FLICK_VELOCITY || projected > threshold;
  return { action: dismiss ? "dismiss" : "settle", velocity };
}
