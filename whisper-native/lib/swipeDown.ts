/**
 * WHISPER NATIVE — Swipe-down-to-dismiss policy
 *
 * Snapchat-style pull-down exit for modal-style pages (Settings, Coins,
 * Composer, Change password, Whisper). A downward drag beginning in the top
 * band dismisses the page through the shared back lock (lib/swipeBack.ts), so
 * a system back echo cannot pop a second screen.
 *
 * WHY A TOP BAND
 *
 * These pages are long vertical ScrollViews. A full-screen downward pan would
 * fight scrolling for the same gesture, so touch-down is restricted to a
 * narrow strip just below the status bar; vertical drags anywhere else keep
 * scrolling normally. Horizontal-dominant drags fail the pan so Android's
 * edge back and TabSwipeNavigator are untouched.
 */
export const SWIPE_DOWN = {
  /** Top band where a dismiss may begin (status bar excluded). */
  topReserve: 8,
  edgeHeight: 44,
  /** Side strips reserved for OS back / edge gestures. */
  sideReserve: 28,
  /** Downward travel before the pan activates. */
  activationOffset: 14,
  /** Horizontal dominance fails the pan. */
  failOffsetX: 16,
  /** Slow drag completes past this fraction of the screen height. */
  completeDistanceRatio: 0.16,
  /** Flick completes when travel + projected velocity crosses this fraction. */
  completeProjectionRatio: 0.4,
  projectionTime: 0.18,
  minFlickDistance: 60,
  minFlickVelocity: 450,
  /** Bounded UI-thread peek before the native pop takes over. */
  maxDrag: 56,
  rubberBand: 0.35,
  overshootCap: 18,
} as const;

/** Routes that dismiss with a top-edge pull-down. */
const SWIPE_DOWN_ROUTES = new Set([
  "settings",
  "coins",
  "create-whisper",
  "change-password",
  "whisper",
]);

export function isSwipeDownRoute(routeName: string | undefined | null): boolean {
  return Boolean(routeName) && SWIPE_DOWN_ROUTES.has(String(routeName));
}

export function shouldCompleteSwipeDown({
  distance,
  velocity,
  height,
}: {
  distance: number;
  velocity: number;
  height: number;
}): boolean {
  if (!(height > 0) || !(distance > 0)) return false;
  if (distance >= height * SWIPE_DOWN.completeDistanceRatio) return true;
  if (distance < SWIPE_DOWN.minFlickDistance || velocity < SWIPE_DOWN.minFlickVelocity) return false;
  return distance + velocity * SWIPE_DOWN.projectionTime >= height * SWIPE_DOWN.completeProjectionRatio;
}

export function clampSwipeDownDrag(distance: number): number {
  const travel = Math.max(0, distance);
  if (travel <= SWIPE_DOWN.maxDrag) return travel;
  return Math.min(
    SWIPE_DOWN.maxDrag + SWIPE_DOWN.overshootCap,
    SWIPE_DOWN.maxDrag + (travel - SWIPE_DOWN.maxDrag) * SWIPE_DOWN.rubberBand,
  );
}

export function swipeDownZone({
  x,
  y,
  width,
  height,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
}): boolean {
  if (width <= 0 || height <= 0) return false;
  if (y < SWIPE_DOWN.topReserve || y > SWIPE_DOWN.topReserve + SWIPE_DOWN.edgeHeight) return false;
  return x >= SWIPE_DOWN.sideReserve && x <= width - SWIPE_DOWN.sideReserve;
}
