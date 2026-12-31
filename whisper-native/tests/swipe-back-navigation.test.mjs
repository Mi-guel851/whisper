import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import {
  SWIPE_BACK,
  SWIPE_BACK_COALESCE_MS,
  claimSwipeBack,
  clampSwipeDistance,
  isBackCoalescing,
  isSwipeBackRoute,
  noteProgrammaticBack,
  shouldCompleteSwipeBack,
} from "../lib/swipeBack.ts";
import {
  blockSwipeBack,
  getSwipeBackBlockedSnapshot,
  isSwipeBackBlocked,
  releaseSwipeBack,
  subscribeSwipeBackBlocked,
} from "../lib/swipeBackGate.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const WIDTH = 390;

test("a slow drag completes only past roughly a third of the width", () => {
  /* Release halfway (the acceptance gesture) must cancel and settle home;
     release past the distance ratio completes even at zero velocity. */
  assert.equal(shouldCompleteSwipeBack({ distance: 0, velocity: 0, width: WIDTH }), false);
  assert.equal(shouldCompleteSwipeBack({ distance: 60, velocity: 0, width: WIDTH }), false);
  assert.equal(shouldCompleteSwipeBack({ distance: WIDTH * 0.32 - 1, velocity: 0, width: WIDTH }), false);
  assert.equal(shouldCompleteSwipeBack({ distance: WIDTH * 0.32, velocity: 0, width: WIDTH }), true);
  assert.equal(shouldCompleteSwipeBack({ distance: WIDTH, velocity: 0, width: WIDTH }), true);
});

test("a fast flick completes from a short drag, but a twitch never does", () => {
  /* 60dp at 800dp/s projects past half the width: completes. */
  assert.equal(shouldCompleteSwipeBack({ distance: 60, velocity: 800, width: WIDTH }), true);
  /* Same distance at a walking pace cancels. */
  assert.equal(shouldCompleteSwipeBack({ distance: 60, velocity: 200, width: WIDTH }), false);
  /* Below the minimum flick travel, no velocity can pop the screen. */
  assert.equal(shouldCompleteSwipeBack({ distance: 20, velocity: 4000, width: WIDTH }), false);
  assert.equal(shouldCompleteSwipeBack({ distance: SWIPE_BACK.minFlickDistance - 1, velocity: 4000, width: WIDTH }), false);
  /* Reverse velocity never helps a short drag complete. */
  assert.equal(shouldCompleteSwipeBack({ distance: 60, velocity: -900, width: WIDTH }), false);
  /* Degenerate widths never complete. */
  assert.equal(shouldCompleteSwipeBack({ distance: 300, velocity: 900, width: 0 }), false);
});

test("the screen follows 1:1 to one width, then rubber-bands with a cap", () => {
  assert.equal(clampSwipeDistance(-50, WIDTH), 0);
  assert.equal(clampSwipeDistance(0, WIDTH), 0);
  assert.equal(clampSwipeDistance(200, WIDTH), 200);
  assert.equal(clampSwipeDistance(WIDTH, WIDTH), WIDTH);
  assert.equal(clampSwipeDistance(WIDTH + 40, WIDTH), WIDTH + 14);
  assert.equal(clampSwipeDistance(WIDTH + 100, WIDTH), WIDTH + SWIPE_BACK.overshootCap);
  assert.equal(clampSwipeDistance(WIDTH + 10000, WIDTH), WIDTH + SWIPE_BACK.overshootCap);
});

test("every nested detail flow is swipe-back eligible", () => {
  /* The required coverage list, by root-stack route name. */
  for (const route of [
    "conversation", // chat conversation -> inbox
    "chat/[conversationId]",
    "chat-profile",
    "profile", // user profile (pushed instances) -> previous
    "u/[username]", // public profile -> Discover/Friends
    "u/[username]/followers",
    "profile/followers",
    "profile/following",
    "appearance", // settings subpages -> Settings
    "privacy",
    "blocked-keywords",
    "blocklist",
    "notification-sounds",
    "storage-data",
    "coins", // coin store -> previous
    "coin-history",
    "post/[id]",
    "topic/[topic]",
    "whisper-detail",
    "friends",
    "discover",
    "premium",
    "verification",
    "saved",
    "favorites",
    "activity-log",
    "analytics",
    "settings",
  ]) {
    assert.equal(isSwipeBackRoute(route), true, `${route} should be swipe-back eligible`);
  }
});

test("roots, gates, calls and the guarded composer are never swipe-back eligible", () => {
  for (const route of [
    "(tabs)",
    "(auth)",
    "index",
    "complete-profile",
    "banned",
    "setup",
    "onboarding",
    "change-password",
    "call",
    "call/[conversationId]",
    "create-whisper",
    "picker-test",
    undefined,
    null,
    "",
  ]) {
    assert.equal(isSwipeBackRoute(route), false, `${String(route)} must not be swipe-back eligible`);
  }
});

test("one physical back claims exactly one pop inside the coalesce window", () => {
  const t0 = 1_000_000;
  assert.equal(isBackCoalescing(t0), false);
  assert.equal(claimSwipeBack(t0), true, "first claim wins");
  assert.equal(claimSwipeBack(t0 + 100), false, "the echo is refused");
  assert.equal(isBackCoalescing(t0 + SWIPE_BACK_COALESCE_MS - 1), true);
  assert.equal(isBackCoalescing(t0 + SWIPE_BACK_COALESCE_MS), false);
  /* A hardware pop claims the same window, so a completing swipe cannot
     pop a second screen behind it. */
  noteProgrammaticBack(t0 + 5000);
  assert.equal(claimSwipeBack(t0 + 5100), false);
  assert.equal(claimSwipeBack(t0 + 5000 + SWIPE_BACK_COALESCE_MS), true);
});

test("overlay blocks hold the gate until every block is released", () => {
  const seen = [];
  const unsubscribe = subscribeSwipeBackBlocked(() => seen.push(getSwipeBackBlockedSnapshot()));
  assert.equal(isSwipeBackBlocked(), false);
  blockSwipeBack("sheet:a");
  blockSwipeBack("sheet:a"); // duplicate registration is idempotent
  blockSwipeBack("viewer:b");
  assert.equal(isSwipeBackBlocked(), true);
  assert.equal(getSwipeBackBlockedSnapshot(), true);
  releaseSwipeBack("sheet:a");
  assert.equal(isSwipeBackBlocked(), true, "second overlay still holds the gate");
  releaseSwipeBack("viewer:b");
  assert.equal(isSwipeBackBlocked(), false);
  releaseSwipeBack("never-held"); // releasing an unknown id is a no-op
  assert.deepEqual(seen, [true, false]);
  unsubscribe();
});

test("the native transitions keep their timings and go edge-only", () => {
  const transitions = read("../lib/transitions.ts");
  assert.match(transitions, /PUSH_TRANSITION = \{[\s\S]*?animation: "slide_from_right",\s*animationDuration: 220/);
  assert.match(transitions, /gestureEnabled: true/);
  assert.match(transitions, /animationMatchesGesture: true/);
  assert.match(transitions, /fullScreenGestureEnabled: false/);
  assert.match(transitions, /MODAL_TRANSITION = \{[\s\S]*?animationDuration: 120/);
  assert.match(transitions, /FADE_TRANSITION = \{[\s\S]*?animationDuration: 120,\s*gestureEnabled: false/);
});

test("the root stack wires the gesture, the reveal and the locked routes", () => {
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /import \{ SwipeBackScreen \} from "@\/components\/SwipeBackScreen";/);
  assert.match(layout, /screenLayout=\{screenWithAssistant\}/);
  assert.match(layout, /<SwipeBackScreen routeName=\{route\?\.name\}>/);
  /* Android reveal: transparent stack background so the previous screen
     shows through the vacated strip during the JS drag. */
  assert.match(layout, /Platform\.OS === "android" \? \{ backgroundColor: "transparent" \}/);
  /* The conversation keeps its freeze, explicitly on the PUSH gesture. */
  assert.match(layout, /name="conversation" options=\{\{ \.\.\.platformPush, freezeOnBlur: true \}\}/);
  /* Both call routes are gesture-locked (the nested route used to inherit
     the PUSH gesture from screenOptions). */
  assert.match(layout, /name="call" options=\{FADE_TRANSITION\}/);
  assert.match(layout, /name="call\/\[conversationId\]" options=\{FADE_TRANSITION\}/);
  /* Hardware back coalesces with the swipe completion through one lock. */
  assert.match(layout, /if \(isBackCoalescing\(\)\) return true;/);
  assert.match(layout, /noteProgrammaticBack\(\);/);
});

test("the Android pan fails before activation outside the edge strip and respects the gate", () => {
  const screen = read("../components/SwipeBackScreen.tsx");
  /* Android-only: iOS keeps the native interactive pop untouched. */
  assert.match(screen, /Platform\.OS === "android"/);
  assert.match(screen, /if \(!onAndroid \|\| !eligible \|\| reduced\) return <>\{children\}<\/>;/);
  /* Touch-down gating: beyond-edge touches fail the pan immediately, so
     carousels/rails/scrolls keep their touches. */
  assert.match(screen, /\.onTouchesDown\(\(event, stateManager\) => \{/);
  assert.match(screen, /stateManager\.fail\(\);/);
  assert.match(screen, /touch\.absoluteX <= SWIPE_BACK\.edgeWidth/);
  /* Vertical dominance inside the strip still belongs to scrolling. */
  assert.match(screen, /\.failOffsetY\(\[-SWIPE_BACK\.failOffsetY, SWIPE_BACK\.failOffsetY\]\)/);
  /* finger-following translation + spring settle on both outcomes. */
  assert.match(screen, /translateX\.value = dirShared\.value \* travel;/);
  assert.match(screen, /withSpring\(0, SETTLE\)/);
  assert.match(screen, /withSpring\(dirShared\.value \* widthShared\.value, \{ \.\.\.SETTLE, velocity: inherited \}\)/);
  /* Completion pops exactly once, through the shared lock. */
  assert.match(screen, /if \(!mountedRef\.current \|\| !claimSwipeBack\(\)\) return;/);
  assert.match(screen, /router\.back\(\);/);
  /* Interrupted gestures settle home instead of stranding the screen. */
  assert.match(screen, /\.onFinalize\(\(_event, success\) => \{/);
});

test("every modal surface family holds the gate while visible", () => {
  for (const [path, anchor] of [
    ["../components/NativeSheet.tsx", "useSwipeBackBlock(visible);"],
    ["../components/MorphSheet.tsx", "useSwipeBackBlock(visible);"],
    ["../components/SpringModal.tsx", "useSwipeBackBlock(shown);"],
    ["../components/feed/FeedDrawer.tsx", "useSwipeBackBlock(visible);"],
    ["../app/conversation.tsx", "useSwipeBackBlock(visible);"],
  ]) {
    assert.ok(read(path).includes(anchor), `${path} must hold the swipe-back gate while visible`);
  }
});

test("Android predictive back is gated OFF in app.json and the manifest plugin together", () => {
  const appJson = JSON.parse(read("../app.json"));
  assert.equal(appJson.expo.android.predictiveBackGestureEnabled, false); /* gated off until device QA (2027-01-01 crash) */
  const plugin = read("../plugins/withWhisperAndroid.js");
  assert.match(plugin, /application\.\$\["android:enableOnBackInvokedCallback"\] = "false";/);
  assert.doesNotMatch(plugin, /enableOnBackInvokedCallback"\] = "true"/);
});
