/**
 * WHISPER NATIVE — Snapchat-style tab-swipe policy (phase 2)
 *
 * The five top-level pages (Home, Discover, Inbox, Whispers, Profile) are a
 * native `NativeTabs` host. Tapping the dock is native, and so is selection;
 * this module is the policy for the other half of a pager-like feel: a
 * horizontal swipe anywhere on an eligible tab page follows the finger,
 * reveals an adjacent-tab peek strip, and switches to the adjacent tab
 * through `openTab`, which stays inside the one tab navigator and never
 * pushes a second dock.
 *
 * WHY NOT react-native-pager-view
 *
 * A real pager would have to replace the `NativeTabs` host, because the
 * native scenes live inside `UITabBarController` / `BottomNavigationView`
 * and cannot be re-parented into a JS pager. That trade loses native dock
 * selection, native badges, scene keep-alive (scroll/state restore) and the
 * deep-link semantics the router already gives the tab group, and it adds a
 * native dependency that forces a store rebuild for every OTA. It is not
 * clearly superior, so phase 2 keeps `NativeTabs` and implements the best
 * achievable peek on top of it (see the fidelity note in
 * `components/TabSwipeNavigator.tsx`): the current scene translates with
 * the finger and an edge strip previews the adjacent tab's name; the commit
 * itself is the native tab switch, so keep-alive, badges and selection stay
 * exactly as native as a dock tap.
 *
 * HOW HORIZONTAL CHILDREN WIN
 *
 * Phase 1 restricted touch-down to narrow edge corridors because the tabs
 * contain horizontal rails (people rail on Home, featured/people rails on
 * Discover, friends strip on Inbox, chip rows). Phase 2 widens the swipe to
 * the full page and gives those children an explicit yield instead:
 * horizontal rails, chip rows and text inputs are wrapped in
 * `components/TabSwipeYield.tsx`, which registers a touch-scoped block in
 * `lib/tabSwipeGate.ts` at touch-down; the tab pan checks that gate before
 * activation (touch-down and touch-move) and fails, so the rail/input keeps
 * the touch. Vertical scrolling never needs the yield: horizontal dominance
 * (`activeOffsetX` vs `failOffsetY`) fails the pan on a mostly-vertical
 * drag, and the activation offset sits above native scroll slop so a
 * scrolling child claims its touch first.
 *
 * Android's OS gesture-back strips (both screen edges) are reserved for the
 * system: a drag starting inside one belongs to Back, not to a tab switch.
 * Touch-downs in the bottom dock region are refused so the native
 * BottomNavigationView / UITabBar keeps every tap.
 *
 * `components/TabSwipeNavigator.tsx` consumes these constants and decisions;
 * everything here is pure so `tests/tab-swipe-navigation.test.mjs` can prove
 * the geometry and thresholds in node. The worklet in the component inlines
 * the same arithmetic (shared values cannot call into this module per frame
 * without a JS hop); keep the two in step.
 */
import { TAB_NAMES, tabFromPathname, type TabName } from "./navigation.ts";

export type TabSwipeDirection = "next" | "previous";

/**
 * Dock labels in swipe order, for the adjacent-tab peek strip. These mirror
 * `NATIVE_TABS` in `lib/nativeTabBar.ts`; that module imports React Native
 * (platform props, theme) so node tests cannot import it — the test suite
 * instead asserts these labels against the `nativeTabBar.ts` source text so
 * the two can never drift silently.
 */
export const TAB_SWIPE_LABELS: Record<TabName, string> = {
  feed: "Home",
  discover: "Discover",
  dms: "Inbox",
  notifications: "Whispers",
  profile: "Profile",
};

/** Gesture tuning. Distances are dp, velocities dp/second. */
export const TAB_SWIPE = {
  /** Edge strip reserved for Android's system back gesture (both edges). */
  androidBackReserve: 20,
  /**
   * Horizontal travel before the pan activates. Deliberately above native
   * scroll slop (~8-10dp) so vertical lists and horizontal rails claim
   * their touches first, and above tap slop so pressables still press.
   */
  activationOffset: 20,
  /** Vertical dominance fails the pan so vertical scrolling always wins. */
  failOffsetY: 12,
  /** Slow drag commits past this fraction of the screen width. */
  completeDistanceRatio: 0.2,
  /** Flick commits when travel + projected velocity crosses this fraction. */
  completeProjectionRatio: 0.45,
  projectionTime: 0.18,
  minFlickDistance: 48,
  minFlickVelocity: 500,
  /**
   * A hard fling back toward the current page cancels the switch even past
   * the distance threshold (pager behaviour), unless the drag already
   * covered half the screen.
   */
  cancelVelocity: 800,
  /**
   * Finger-following peek: the scene translates 1:1 up to this fraction of
   * the width (capped in dp so tablets do not slide absurdly), then
   * rubber-bands. The cap stays below half the screen because the adjacent
   * scene itself cannot be shown (NativeTabs scenes are native-mounted);
   * the peek strip behind the scene carries the preview instead.
   */
  maxDragRatio: 0.3,
  maxDragCap: 128,
  /** At the first/last tab there is no adjacent page: resist early. */
  endResistanceCap: 28,
  rubberBand: 0.35,
  overshootCap: 24,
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

/** Both neighbours of a tab (either may be null at an end), for peek labels. */
export function adjacentTabs(current: TabName | null): {
  previous: TabName | null;
  next: TabName | null;
} {
  return {
    previous: tabForSwipe(current, "previous"),
    next: tabForSwipe(current, "next"),
  };
}

/**
 * Which tab a physical drag direction means. Dragging left pulls the next
 * page in (LTR); RTL mirrors the whole dock, so it mirrors the swipe too.
 * A zero translation has no direction yet.
 */
export function tabSwipeDirectionForTranslation(
  translationX: number,
  rtl = false,
): TabSwipeDirection | null {
  if (!Number.isFinite(translationX) || translationX === 0) return null;
  const towardNext = rtl ? translationX > 0 : translationX < 0;
  return towardNext ? "next" : "previous";
}

/**
 * Whether a released swipe commits the tab change.
 * `distance` is raw finger travel along the swipe direction (not the bounded
 * visual peek) and `velocity` is signed along that direction, so a fling
 * back toward the current page arrives negative.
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
  if (velocity <= -TAB_SWIPE.cancelVelocity && distance < width * 0.5) return false;
  if (distance >= width * TAB_SWIPE.completeDistanceRatio) return true;
  if (distance < TAB_SWIPE.minFlickDistance || velocity < TAB_SWIPE.minFlickVelocity) return false;
  const projected = distance + velocity * TAB_SWIPE.projectionTime;
  return projected >= width * TAB_SWIPE.completeProjectionRatio;
}

/** The 1:1 finger-following limit for a screen width. */
export function tabSwipeMaxDrag(width: number): number {
  if (!(width > 0)) return 0;
  return Math.min(width * TAB_SWIPE.maxDragRatio, TAB_SWIPE.maxDragCap);
}

/**
 * Bounded, rubber-banded UI-thread peek during a drag. `distance` is travel
 * along the swipe direction; when there is no adjacent tab that way the cap
 * collapses to the end-resistance limit so the page barely gives.
 */
export function clampTabSwipeDrag(
  distance: number,
  width: number,
  hasAdjacent = true,
): number {
  const travel = Math.max(0, distance);
  const cap = hasAdjacent ? tabSwipeMaxDrag(width) : TAB_SWIPE.endResistanceCap;
  if (travel <= cap) return travel;
  return Math.min(
    cap + TAB_SWIPE.overshootCap,
    cap + (travel - cap) * TAB_SWIPE.rubberBand,
  );
}

/** Peek-strip reveal progress, 0 (hidden) to 1 (fully revealed). */
export function tabSwipePeekProgress(distance: number, width: number): number {
  const cap = tabSwipeMaxDrag(width);
  if (!(cap > 0)) return 0;
  return Math.min(1, Math.max(0, distance) / cap);
}

/**
 * Whether a touch-down may start a tab swipe at all, before direction is
 * known. The full page is eligible except the dock region, the status-bar
 * strip, and — on Android — the OS back strips at both edges. Direction is
 * decided later from the drag itself, so both neighbours are reachable from
 * anywhere on the page.
 */
export function isTabSwipeTouchDownEligible({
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
}): boolean {
  if (width <= 0 || height <= 0) return false;
  if (y <= TAB_SWIPE.topReserve || y >= height - TAB_SWIPE.dockReserve) return false;
  if (android && (x < TAB_SWIPE.androidBackReserve || x > width - TAB_SWIPE.androidBackReserve)) {
    return false;
  }
  return x >= 0 && x <= width;
}

/**
 * Gate checked at touch-down: only a visible tab surface may be swiped.
 * `blocked` is the overlay gate (`lib/swipeBackGate.ts`: sheets, modals,
 * the feed drawer, photo viewer); `touchYielded` is the touch-scoped yield
 * (`lib/tabSwipeGate.ts`: horizontal rails, chip rows, text inputs).
 * Pushed screens (conversation, calls, auth, settings, …) fail the pathname
 * check, so their swipe-back / swipe-reply gestures are untouched.
 * Reduced motion disables the finger-following swipe entirely; the native
 * dock remains the switcher.
 */
export function isTabSwipeEnabled({
  pathname,
  blocked,
  reducedMotion,
  touchYielded = false,
}: {
  pathname: string | null | undefined;
  blocked: boolean;
  reducedMotion: boolean;
  touchYielded?: boolean;
}): boolean {
  return !blocked && !touchYielded && !reducedMotion && tabFromPathname(pathname) !== null;
}

/** One gesture never traverses more than one tab within the cooldown. */
export function isTabSwipeCoolingDown(now: number, lastSwitchAt: number): boolean {
  return now - lastSwitchAt < TAB_SWIPE.cooldownMs;
}
