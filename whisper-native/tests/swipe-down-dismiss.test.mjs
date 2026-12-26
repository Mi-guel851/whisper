import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  SWIPE_DOWN,
  clampSwipeDownDrag,
  isSwipeDownRoute,
  shouldCompleteSwipeDown,
  swipeDownZone,
} from "../lib/swipeDown.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const HEIGHT = 844;
const WIDTH = 390;

test("only modal pages are swipe-down dismissible", () => {
  for (const route of ["settings", "coins", "create-whisper", "change-password", "whisper"]) {
    assert.equal(isSwipeDownRoute(route), true, `${route} should dismiss on pull-down`);
  }
  for (const route of ["(tabs)", "conversation", "call", "call/[conversationId]", undefined, null, ""]) {
    assert.equal(isSwipeDownRoute(route), false, `${String(route)} must not pull down`);
  }
});

test("a slow pull dismisses past ~16% of the height, a flick needs travel and speed", () => {
  const threshold = HEIGHT * SWIPE_DOWN.completeDistanceRatio;
  assert.equal(shouldCompleteSwipeDown({ distance: 0, velocity: 0, height: HEIGHT }), false);
  assert.equal(shouldCompleteSwipeDown({ distance: threshold - 1, velocity: 0, height: HEIGHT }), false);
  assert.equal(shouldCompleteSwipeDown({ distance: threshold, velocity: 0, height: HEIGHT }), true);
  assert.equal(shouldCompleteSwipeDown({ distance: 60, velocity: 1800, height: HEIGHT }), true);
  assert.equal(shouldCompleteSwipeDown({ distance: 60, velocity: 300, height: HEIGHT }), false);
  assert.equal(shouldCompleteSwipeDown({ distance: 20, velocity: 4000, height: HEIGHT }), false);
  assert.equal(shouldCompleteSwipeDown({ distance: 100, velocity: 900, height: 0 }), false);
});

test("the visual pull is bounded and rubber-banded", () => {
  assert.equal(clampSwipeDownDrag(-10), 0);
  assert.equal(clampSwipeDownDrag(30), 30);
  assert.equal(clampSwipeDownDrag(SWIPE_DOWN.maxDrag), SWIPE_DOWN.maxDrag);
  assert.equal(clampSwipeDownDrag(10000), SWIPE_DOWN.maxDrag + SWIPE_DOWN.overshootCap);
});

test("only the top band between the side margins starts a dismiss", () => {
  const base = { width: WIDTH, height: HEIGHT };
  assert.equal(swipeDownZone({ ...base, x: 180, y: 20 }), true);
  assert.equal(swipeDownZone({ ...base, x: 180, y: 400 }), false, "scroll owns the body");
  assert.equal(swipeDownZone({ ...base, x: 180, y: 2 }), false, "status bar excluded");
  assert.equal(swipeDownZone({ ...base, x: 10, y: 20 }), false, "left edge back stays native");
  assert.equal(swipeDownZone({ ...base, x: WIDTH - 10, y: 20 }), false, "right edge stays free");
});

test("the root stack wires swipe-down and instant pushed scenes", () => {
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /import \{ SwipeDownDismiss \} from "@\/components\/SwipeDownDismiss";/);
  assert.match(layout, /<SwipeDownDismiss routeName=\{route\?\.name\}>/);
  assert.match(layout, /<SpringScreen instant backgroundColor=/);
  assert.match(layout, /pauseUiWork\(owner, 180\)/);
  assert.match(layout, /Platform\.OS === "android" \? FAST_ANDROID_PUSH_TRANSITION : PUSH_TRANSITION/);
});

test("the swipe-down component keeps ScrollViews, overlays and the back lock intact", () => {
  const comp = read("../components/SwipeDownDismiss.tsx");
  assert.match(comp, /Gesture\.Pan\(\)/);
  assert.match(comp, /\.activeOffsetY\(\[SWIPE_DOWN\.activationOffset, Number\.MAX_SAFE_INTEGER\]\)/);
  assert.match(comp, /\.failOffsetX\(\[-SWIPE_DOWN\.failOffsetX, SWIPE_DOWN\.failOffsetX\]\)/);
  assert.match(comp, /\.onTouchesDown\(\(event, stateManager\) => \{/);
  assert.match(comp, /stateManager\.fail\(\);/);
  assert.match(comp, /useSyncExternalStore\(/);
  assert.match(comp, /subscribeSwipeBackBlocked/);
  assert.match(comp, /claimSwipeBack\(\)/);
  assert.match(comp, /router\.back\(\);/);
  assert.match(comp, /\.onFinalize\(\(_event, success\) => \{/);
});
