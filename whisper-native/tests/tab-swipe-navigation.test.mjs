import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  TAB_SWIPE,
  TAB_SWIPE_LABELS,
  adjacentTabs,
  clampTabSwipeDrag,
  isTabSwipeCoolingDown,
  isTabSwipeEnabled,
  isTabSwipeTouchDownEligible,
  shouldSwitchTab,
  tabForSwipe,
  tabSwipeDirectionForTranslation,
  tabSwipeMaxDrag,
  tabSwipePeekProgress,
} from "../lib/tabSwipe.ts";
import {
  beginTabSwipeYield,
  endTabSwipeYield,
  getTabSwipeYieldSnapshot,
  isTabSwipeYielded,
  nextTabSwipeYieldId,
  subscribeTabSwipeYield,
} from "../lib/tabSwipeGate.ts";
import { TAB_NAMES as NATIVE_TAB_NAMES } from "../lib/navigation.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const WIDTH = 390;
const HEIGHT = 844;

test("swipes walk the native dock order and never wrap", () => {
  assert.deepEqual(NATIVE_TAB_NAMES, ["feed", "discover", "dms", "notifications", "profile"]);
  assert.equal(tabForSwipe("feed", "previous"), null);
  assert.equal(tabForSwipe("feed", "next"), "discover");
  assert.equal(tabForSwipe("discover", "next"), "dms");
  assert.equal(tabForSwipe("dms", "previous"), "discover");
  assert.equal(tabForSwipe("notifications", "next"), "profile");
  assert.equal(tabForSwipe("profile", "next"), null);
  assert.equal(tabForSwipe("profile", "previous"), "notifications");
  assert.equal(tabForSwipe(null, "next"), null);
  assert.equal(tabForSwipe("conversation", "next"), null);
  assert.deepEqual(adjacentTabs("feed"), { previous: null, next: "discover" });
  assert.deepEqual(adjacentTabs("dms"), { previous: "discover", next: "notifications" });
  assert.deepEqual(adjacentTabs("profile"), { previous: "notifications", next: null });
  assert.deepEqual(adjacentTabs(null), { previous: null, next: null });
});

test("peek labels mirror the native dock labels in order", () => {
  assert.deepEqual(
    NATIVE_TAB_NAMES.map((name) => TAB_SWIPE_LABELS[name]),
    ["Home", "Discover", "Inbox", "Whispers", "Profile"],
  );
  /* nativeTabBar.ts imports React Native, so assert against its source:
     the dock labels and the peek labels must never drift apart. */
  const dock = read("../lib/nativeTabBar.ts");
  const labels = [...dock.matchAll(/name: "(feed|discover|dms|notifications|profile)",\s*\n\s*label: "([^"]+)"/g)]
    .map((match) => [match[1], match[2]]);
  assert.deepEqual(labels, NATIVE_TAB_NAMES.map((name) => [name, TAB_SWIPE_LABELS[name]]));
});

test("drag direction decides the neighbour, mirrored in RTL", () => {
  assert.equal(tabSwipeDirectionForTranslation(-80), "next", "drag left pulls next page in");
  assert.equal(tabSwipeDirectionForTranslation(80), "previous", "drag right reveals previous");
  assert.equal(tabSwipeDirectionForTranslation(-80, true), "previous");
  assert.equal(tabSwipeDirectionForTranslation(80, true), "next");
  assert.equal(tabSwipeDirectionForTranslation(0), null);
  assert.equal(tabSwipeDirectionForTranslation(Number.NaN), null);
});

test("a slow drag commits past 20% of the width, a flick needs real travel and speed", () => {
  const threshold = WIDTH * TAB_SWIPE.completeDistanceRatio;
  assert.equal(shouldSwitchTab({ distance: 0, velocity: 0, width: WIDTH }), false);
  assert.equal(shouldSwitchTab({ distance: threshold - 1, velocity: 0, width: WIDTH }), false);
  assert.equal(shouldSwitchTab({ distance: threshold, velocity: 0, width: WIDTH }), true);
  assert.equal(shouldSwitchTab({ distance: 56, velocity: 900, width: WIDTH }), true);
  assert.equal(shouldSwitchTab({ distance: 56, velocity: 300, width: WIDTH }), false);
  assert.equal(shouldSwitchTab({ distance: 20, velocity: 4000, width: WIDTH }), false);
  assert.equal(shouldSwitchTab({ distance: 100, velocity: 0, width: 0 }), false);
  assert.equal(shouldSwitchTab({ distance: -100, velocity: 900, width: WIDTH }), false);
});

test("a hard fling back cancels the switch unless the drag covered half the screen", () => {
  const past = WIDTH * TAB_SWIPE.completeDistanceRatio + 20;
  assert.equal(shouldSwitchTab({ distance: past, velocity: -900, width: WIDTH }), false);
  assert.equal(shouldSwitchTab({ distance: past, velocity: -300, width: WIDTH }), true);
  assert.equal(shouldSwitchTab({ distance: WIDTH * 0.6, velocity: -900, width: WIDTH }), true);
});

test("the peek follows the finger 1:1 to its cap, then rubber-bands; ends resist early", () => {
  const cap = tabSwipeMaxDrag(WIDTH);
  assert.equal(cap, Math.min(WIDTH * TAB_SWIPE.maxDragRatio, TAB_SWIPE.maxDragCap));
  assert.equal(tabSwipeMaxDrag(2000), TAB_SWIPE.maxDragCap, "tablet peek stays bounded");
  assert.equal(clampTabSwipeDrag(-12, WIDTH), 0);
  assert.equal(clampTabSwipeDrag(30, WIDTH), 30);
  assert.equal(clampTabSwipeDrag(cap, WIDTH), cap);
  assert.equal(clampTabSwipeDrag(cap + 40, WIDTH), cap + 14);
  assert.equal(clampTabSwipeDrag(10000, WIDTH), cap + TAB_SWIPE.overshootCap);
  assert.equal(clampTabSwipeDrag(30, WIDTH, false), TAB_SWIPE.endResistanceCap + 0.7);
  assert.equal(clampTabSwipeDrag(10000, WIDTH, false), TAB_SWIPE.endResistanceCap + TAB_SWIPE.overshootCap);
  assert.equal(tabSwipePeekProgress(0, WIDTH), 0);
  assert.equal(tabSwipePeekProgress(cap / 2, WIDTH), 0.5);
  assert.equal(tabSwipePeekProgress(cap * 2, WIDTH), 1);
  assert.equal(tabSwipePeekProgress(50, 0), 0);
});

test("the full page may start a swipe except dock, status strip and Android back strips", () => {
  const ios = { width: WIDTH, height: HEIGHT, android: false };
  assert.equal(isTabSwipeTouchDownEligible({ ...ios, x: 10, y: 300 }), true);
  assert.equal(isTabSwipeTouchDownEligible({ ...ios, x: 200, y: 300 }), true, "mid-page swipe");
  assert.equal(isTabSwipeTouchDownEligible({ ...ios, x: 380, y: 300 }), true);
  assert.equal(isTabSwipeTouchDownEligible({ ...ios, x: 200, y: HEIGHT - 40 }), false, "dock taps stay native");
  assert.equal(isTabSwipeTouchDownEligible({ ...ios, x: 200, y: 2 }), false, "status bar is not a swipe");
  assert.equal(isTabSwipeTouchDownEligible({ ...ios, x: -1, y: 300 }), false);
  assert.equal(isTabSwipeTouchDownEligible({ ...ios, x: 200, y: 300, width: 0 }), false);

  const android = { ...ios, android: true };
  assert.equal(isTabSwipeTouchDownEligible({ ...android, x: 10, y: 300 }), false, "OS back strip stays with the system");
  assert.equal(isTabSwipeTouchDownEligible({ ...android, x: WIDTH - 10, y: 300 }), false, "right back strip too");
  assert.equal(isTabSwipeTouchDownEligible({ ...android, x: 40, y: 300 }), true);
  assert.equal(isTabSwipeTouchDownEligible({ ...android, x: 200, y: 300 }), true);
  assert.equal(isTabSwipeTouchDownEligible({ ...android, x: WIDTH - 40, y: 300 }), true);
});

test("swipe gate respects overlays, yielded touches, reduced motion and pushed routes", () => {
  for (const pathname of ["/feed", "/discover", "/dms", "/notifications", "/profile"]) {
    assert.equal(
      isTabSwipeEnabled({ pathname, blocked: false, reducedMotion: false }),
      true,
      `${pathname} is an eligible tab root`,
    );
  }
  assert.equal(isTabSwipeEnabled({ pathname: "/feed", blocked: true, reducedMotion: false }), false);
  assert.equal(isTabSwipeEnabled({ pathname: "/feed", blocked: false, reducedMotion: true }), false);
  assert.equal(
    isTabSwipeEnabled({ pathname: "/dms", blocked: false, reducedMotion: false, touchYielded: true }),
    false,
    "a rail/input touch never switches tabs",
  );
  for (const pathname of ["/conversation", "/call", "/call/abc", "/login", "/settings", "/coins", "/(tabs)", null, ""]) {
    assert.equal(isTabSwipeEnabled({ pathname, blocked: false, reducedMotion: false }), false,
      `${String(pathname)} is not a tab surface`);
  }
});

test("the yield gate is touch-scoped, counted and subscribable", () => {
  const a = nextTabSwipeYieldId();
  const b = nextTabSwipeYieldId();
  assert.notEqual(a, b);
  let notices = 0;
  const unsubscribe = subscribeTabSwipeYield(() => { notices += 1; });
  assert.equal(isTabSwipeYielded(), false);
  assert.equal(getTabSwipeYieldSnapshot(), false);
  beginTabSwipeYield(a);
  assert.equal(isTabSwipeYielded(), true);
  assert.equal(getTabSwipeYieldSnapshot(), true);
  beginTabSwipeYield(b);
  endTabSwipeYield(a);
  assert.equal(isTabSwipeYielded(), true, "second touch still holds the yield");
  endTabSwipeYield(b);
  assert.equal(isTabSwipeYielded(), false);
  endTabSwipeYield(b);
  assert.equal(isTabSwipeYielded(), false, "double release is a no-op");
  assert.ok(notices >= 2, "subscribers hear hold and release");
  unsubscribe();
});

test("one gesture cannot traverse two tabs inside the cooldown", () => {
  const t0 = 1_000_000;
  assert.equal(isTabSwipeCoolingDown(t0, t0 - 10), true);
  assert.equal(isTabSwipeCoolingDown(t0, t0 - TAB_SWIPE.cooldownMs), false);
});

test("the root stack mounts the tab swipe layer only on the tab shell", () => {
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /import \{ TabSwipeNavigator \} from "@\/components\/TabSwipeNavigator";/);
  assert.match(layout, /route\?\.name === "\(tabs\)" \? <TabSwipeNavigator>\{children\}<\/TabSwipeNavigator>/);
});

test("the gesture component keeps vertical scroll, rails, overlays and Android back intact", () => {
  const comp = read("../components/TabSwipeNavigator.tsx");
  assert.match(comp, /Gesture\.Pan\(\)/);
  assert.match(comp, /\.maxPointers\(1\)/);
  assert.match(comp, /\.activeOffsetX\(\[-activation, activation\]\)/);
  assert.match(comp, /\.failOffsetY\(\[-TAB_SWIPE\.failOffsetY, TAB_SWIPE\.failOffsetY\]\)/);
  assert.match(comp, /\.onTouchesDown\(\(event, stateManager\) => \{/);
  assert.match(comp, /\.onTouchesMove\(\(_event, stateManager\) => \{/);
  assert.match(comp, /stateManager\.fail\(\);/);
  assert.match(comp, /touch\.absoluteY >= heightShared\.value - TAB_SWIPE\.dockReserve/);
  assert.match(comp, /TAB_SWIPE\.androidBackReserve/);
  assert.match(comp, /isTabSwipeEnabled\(\{ pathname, blocked, reducedMotion: reduced \}\)/);
  assert.match(comp, /subscribeSwipeBackBlocked/);
  assert.match(comp, /subscribeTabSwipeYield/);
  assert.match(comp, /yieldShared\.value/);
  /* Adjacent-tab peek strip, labelled from the pure policy. */
  assert.match(comp, /TAB_SWIPE_LABELS\[leftTab\]/);
  assert.match(comp, /TAB_SWIPE_LABELS\[rightTab\]/);
  assert.match(comp, /pointerEvents="none"/);
  /* Navigation goes through openTab (switch inside the one dock), never push,
     so native selection/badges/keep-alive stay in sync. */
  assert.match(comp, /openTab\(target, \{ pathname: before \}\)/);
  assert.doesNotMatch(comp, /router\.push/);
  /* No pager dependency: NativeTabs stays the host. */
  assert.doesNotMatch(comp, /from "react-native-pager-view"/);
  const pkg = JSON.parse(read("../package.json"));
  assert.equal(pkg.dependencies["react-native-pager-view"], undefined);
});

test("every horizontal surface on a tab root yields its touches", () => {
  const yieldImport = /import \{ TabSwipeYield \} from "@\/components\/TabSwipeYield";/;
  const surfaces = [
    ["../components/home/HomePeopleRail.tsx", 1, "Home people rail"],
    ["../components/home/AppHomeDetails.tsx", 1, "Home chip row"],
    ["../app/(tabs)/discover.tsx", 3, "Discover featured + people rails"],
    ["../app/(tabs)/dms.tsx", 2, "Inbox friends strip + search input"],
  ];
  for (const [path, expected, label] of surfaces) {
    const source = read(path);
    assert.match(source, yieldImport, `${label} imports the yield`);
    assert.equal(
      (source.match(/<TabSwipeYield>/g) ?? []).length,
      expected,
      `${label} wraps ${expected} surface(s)`,
    );
    assert.equal(
      (source.match(/<\/TabSwipeYield>/g) ?? []).length,
      expected,
      `${label} closes every yield`,
    );
  }
  /* Whispers and Profile have no horizontal rails/inputs on the tab root,
     so they are eligible across the full page with no yield wrapper. */
  for (const path of ["../app/(tabs)/notifications.tsx", "../screens/profile/ProfileScreen.tsx"]) {
    const source = read(path);
    assert.doesNotMatch(source, /^\s+horizontal$/m, `${path} has no horizontal rail to yield`);
  }
});

test("the yield wrapper is passive and releases on unmount", () => {
  const comp = read("../components/TabSwipeYield.tsx");
  assert.match(comp, /onTouchStart=\{\(\) => beginTabSwipeYield\(id\)\}/);
  assert.match(comp, /onTouchEnd=\{\(\) => endTabSwipeYield\(id\)\}/);
  assert.match(comp, /onTouchCancel=\{\(\) => endTabSwipeYield\(id\)\}/);
  assert.match(comp, /useEffect\(\(\) => \(\) => endTabSwipeYield\(id\), \[id\]\)/);
  assert.doesNotMatch(comp, /onStartShouldSetResponder|GestureDetector/);
});
