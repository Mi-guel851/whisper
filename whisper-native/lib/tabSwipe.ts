/**
 * WHISPER NATIVE — Snapchat-style tab-swipe policy
 *
 * The five top-level pages (Home, Discover, Inbox, Whispers, Profile) are a
 * native `NativeTabs` host. Tapping the dock is native, and so is selection;
 * this module adds the other half of a pager-like feel: a horizontal swipe
 * switches to the adjacent tab through `openTab`, which stays inside the one
 * tab navigator and never pushes a second dock.
 *
 * WHY AN EDGE CORRIDOR, NOT A FULL-WIDTH PAN
 *
 * Snapchat's three main pages have no horizontal carousels, so a full-width
 * pan is safe there. Whisper's tabs do: the people rail on Home, the topic
 * and story rails on Discover and Inbox, and filter chip rows. A full-width
 * RNGH pan would race those native horizontal ScrollViews for the same touch
 * and make both jank. Restricting touch-down to narrow left/right corridors
 * keeps every rail, vertical scroll, bubble reaction, sheet and dock tap
 * exactly as before, while still giving finger-driven left/right page moves.
 *
 * Android's OS edge-back strip (the far-left ~24dp) is reserved for the
 * system: a rightward drag from there belongs to Back, not to "previous tab".
 * On Android the previous-tab corridor therefore starts just inside that
 * strip. Touch-downs in the bottom dock region are refused so the native
 * BottomNavigationView keeps every tap.
 *
 * `components/TabSwipeNavigator.tsx` consumes these constants and decisions;
 * everything here is pure so `tests/tab-swipe-navigation.test.mjs` can prove
 * the geometry and thresholds in node.
 */
import { TAB_NAMES, tabFromPathname, type TabName } from "./navigation.ts";

export type TabSwipeDirection = "next" | "previous";
export type TabSwipeZone = TabSwipeDirection | null;

/** Gesture tuning. Distances are dp, velocities dp/second. */
export const TAB_SWIPE = {
  /** Width of each side corridor where a tab swipe may begin. */
  edgeWidth: 40,
  /** Far-left strip reserved for Android's system back gesture. */
  androidBackReserve: 24,
  /** Horizontal travel before the pan activates (below this, taps win). */
  activationOffset: 14,
  /** Vertical dominance fails the pan so vertical scrolling always wins. */
  failOffsetY: 16,
  /** Slow drag completes past this fraction of the screen width. */
  completeDistanceRatio: 0.16,
  /** Flick completes when travel + projected velocity crosses this fraction. */
  completeProjectionRatio: 0.42,
  projectionTime: 0.18,
  minFlickDistance: 56,
  minFlickVelocity: 420,
  /** Bound on the UI-thread drag feedback; the native tab switch does the rest. */
  maxDrag: 48,
  rubberBand: 0.35,
  overshootCap: 16,
  /** Bottom dock + top status-bar zones that never start a tab swipe. */
  dockReserve: 96,
  topReserve: 8,
  /** Debounce so one gesture cannot traverse two tabs. */
  cooldownMs: 260,
} as const;

/** Adjacent tab in the native dock order, or null at either end (no wrap). */
export function tabForSwipe(
  current: TabName | null,
  direction: TabSwipeDirection,
): TabName | null {
  if (!current) return null;
  const index = TAB_NAMES.indexOf(current);
  if (index < 0) return null;
  const next = index + (direction === "next" ? 1 : -1);
  return TAB_NAMES[next] ?? null;
}

/**
 * Whether a released swipe commits the tab change.
 * `distance` is raw finger travel along the swipe direction (not the bounded
 * visual feedback) and `velocity` is signed along that direction.
 */
export function shouldSwitchTab({
  distance,
  velocity,
  width,
}: {
  distance: number;
  velocity: number;
  width: number;
}): boolean {
  if (!(width > 0) || !(distance > 0)) return false;
  if (distance >= width * TAB_SWIPE.completeDistanceRatio) return true;
  if (distance < TAB_SWIPE.minFlickDistance || velocity < TAB_SWIPE.minFlickVelocity) return false;
  const projected = distance + velocity * TAB_SWIPE.projectionTime;
  return projected >= width * TAB_SWIPE.completeProjectionRatio;
}

/** Bounded, rubber-banded UI-thread peek during a drag. */
export function clampTabSwipeDrag(distance: number): number {
  const travel = Math.max(0, distance);
  if (travel <= TAB_SWIPE.maxDrag) return travel;
  return Math.min(
    TAB_SWIPE.maxDrag + TAB_SWIPE.overshootCap,
    TAB_SWIPE.maxDrag + (travel - TAB_SWIPE.maxDrag) * TAB_SWIPE.rubberBand,
  );
}

/** Which corridor (if any) owns a touch-down. */
export function tabSwipeZone({
  x,
  y,
  width,
  height,
  android = false,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  android?: boolean;
}): TabSwipeZone {
  if (width <= 0 || height <= 0) return null;
  if (y <= TAB_SWIPE.topReserve || y >= height - TAB_SWIPE.dockReserve) return null;

  const leftStart = android ? TAB_SWIPE.androidBackReserve : 0;
  const leftEnd = leftStart + TAB_SWIPE.edgeWidth;
  if (x >= leftStart && x <= leftEnd) return "previous";
  if (x >= width - TAB_SWIPE.edgeWidth && x <= width) return "next";
  return null;
}

/** Gate checked at touch-down: only a visible tab surface may be swiped. */
export function isTabSwipeEnabled({
  pathname,
  blocked,
  reducedMotion,
}: {
  pathname: string | null | undefined;
  blocked: boolean;
  reducedMotion: boolean;
}): boolean {
  return !blocked && !reducedMotion && tabFromPathname(pathname) !== null;
}

/** One gesture never traverses more than one tab within the cooldown. */
export function isTabSwipeCoolingDown(now: number, lastSwitchAt: number): boolean {
  return now - lastSwitchAt < TAB_SWIPE.cooldownMs;
}
