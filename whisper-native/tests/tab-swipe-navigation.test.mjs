import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  TAB_SWIPE,
  clampTabSwipeDrag,
  isTabSwipeCoolingDown,
  isTabSwipeEnabled,
  shouldSwitchTab,
  tabForSwipe,
  tabSwipeZone,
} from "../lib/tabSwipe.ts";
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
});

test("a slow drag commits past ~16% of the width, a flick needs real travel and speed", () => {
  const threshold = WIDTH * TAB_SWIPE.completeDistanceRatio;
  assert.equal(shouldSwitchTab({ distance: 0, velocity: 0, width: WIDTH }), false);
  assert.equal(shouldSwitchTab({ distance: threshold - 1, velocity: 0, width: WIDTH }), false);
  assert.equal(shouldSwitchTab({ distance: threshold, velocity: 0, width: WIDTH }), true);
  assert.equal(shouldSwitchTab({ distance: 56, velocity: 700, width: WIDTH }), true);
  assert.equal(shouldSwitchTab({ distance: 56, velocity: 300, width: WIDTH }), false);
  assert.equal(shouldSwitchTab({ distance: 20, velocity: 4000, width: WIDTH }), false);
  assert.equal(shouldSwitchTab({ distance: 100, velocity: 0, width: 0 }), false);
  assert.equal(shouldSwitchTab({ distance: -100, velocity: 900, width: WIDTH }), false);
});

test("the visual drag is bounded and rubber-banded", () => {
  assert.equal(clampTabSwipeDrag(-12), 0);
  assert.equal(clampTabSwipeDrag(0), 0);
  assert.equal(clampTabSwipeDrag(30), 30);
  assert.equal(clampTabSwipeDrag(TAB_SWIPE.maxDrag), TAB_SWIPE.maxDrag);
  assert.equal(clampTabSwipeDrag(TAB_SWIPE.maxDrag + 30), TAB_SWIPE.maxDrag + 10.5);
  assert.equal(clampTabSwipeDrag(10000), TAB_SWIPE.maxDrag + TAB_SWIPE.overshootCap);
});

test("only edge corridors above the dock own a swipe; Android reserves its back strip", () => {
  const ios = { width: WIDTH, height: HEIGHT, android: false };
  assert.equal(tabSwipeZone({ ...ios, x: 10, y: 300 }), "previous");
  assert.equal(tabSwipeZone({ ...ios, x: 380, y: 300 }), "next");
  assert.equal(tabSwipeZone({ ...ios, x: 200, y: 300 }), null);
  assert.equal(tabSwipeZone({ ...ios, x: 10, y: HEIGHT - 40 }), null, "dock taps stay native");
  assert.equal(tabSwipeZone({ ...ios, x: 10, y: 2 }), null, "status bar is not a swipe");

  const android = { ...ios, android: true };
  assert.equal(tabSwipeZone({ ...android, x: 10, y: 300 }), null, "OS back strip stays with the system");
  assert.equal(tabSwipeZone({ ...android, x: 40, y: 300 }), "previous");
  assert.equal(tabSwipeZone({ ...android, x: 370, y: 300 }), "next");
});

test("swipe gate respects overlays, reduced motion and pushed routes", () => {
  assert.equal(isTabSwipeEnabled({ pathname: "/feed", blocked: false, reducedMotion: false }), true);
  assert.equal(isTabSwipeEnabled({ pathname: "/dms", blocked: false, reducedMotion: false }), true);
  assert.equal(isTabSwipeEnabled({ pathname: "/feed", blocked: true, reducedMotion: false }), false);
  assert.equal(isTabSwipeEnabled({ pathname: "/feed", blocked: false, reducedMotion: true }), false);
  for (const pathname of ["/conversation", "/settings", "/coins", "/(tabs)", null, ""]) {
    assert.equal(isTabSwipeEnabled({ pathname, blocked: false, reducedMotion: false }), false,
      `${String(pathname)} is not a tab surface`);
  }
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
  assert.match(comp, /GestureHandler|Gesture\.Pan\(\)/);
  assert.match(comp, /\.activeOffsetX\(\[-activation, activation\]\)/);
  assert.match(comp, /\.failOffsetY\(\[-TAB_SWIPE\.failOffsetY, TAB_SWIPE\.failOffsetY\]\)/);
  assert.match(comp, /\.onTouchesDown\(\(event, stateManager\) => \{/);
  assert.match(comp, /stateManager\.fail\(\);/);
  assert.match(comp, /touch\.absoluteY >= heightShared\.value - TAB_SWIPE\.dockReserve/);
  assert.match(comp, /TAB_SWIPE\.androidBackReserve/);
  assert.match(comp, /isTabSwipeEnabled\(\{ pathname, blocked, reducedMotion: reduced \}\)/);
  assert.match(comp, /useSyncExternalStore\(/);
  assert.match(comp, /subscribeSwipeBackBlocked/);
  /* Navigation goes through openTab (switch inside the one dock), never push. */
  assert.match(comp, /openTab\(target, \{ pathname: pathnameRef\.current \}\)/);
  assert.doesNotMatch(comp, /router\.push/);
});
