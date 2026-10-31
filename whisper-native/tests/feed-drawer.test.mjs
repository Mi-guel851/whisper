/*
 * The feed drawer: the store that carries it across the tab bar and pushed
 * screens, and the wiring that mounts it once at the root and opens it from the feed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { loadStripped } from "./helpers/load-stripped.mjs";
const { closeFeedDrawer, getFeedDrawerState, observeFeedDrawerMotion, openFeedDrawer, subscribeFeedDrawer } =
  loadStripped(new URL("../lib/feedDrawerStore.ts", import.meta.url), { react: {} },
    ["closeFeedDrawer", "getFeedDrawerState", "observeFeedDrawerMotion", "openFeedDrawer", "subscribeFeedDrawer"]);

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const payload = (overrides = {}) => ({
  userId: "user-1",
  question: "What is one thing you never say out loud?",
  spotlight: null,
  ...overrides,
});

function reset() {
  closeFeedDrawer();
}

test("the drawer starts closed with an empty payload", () => {
  reset();
  const state = getFeedDrawerState();
  assert.equal(state.visible, false);
  assert.equal(state.payload.userId, null);
});

test("opening sets the payload and notifies subscribers once", () => {
  reset();
  let calls = 0;
  const unsubscribe = subscribeFeedDrawer(() => (calls += 1));
  openFeedDrawer(payload());
  assert.equal(getFeedDrawerState().visible, true);
  assert.equal(getFeedDrawerState().payload.question, payload().question);
  assert.equal(calls, 1);
  unsubscribe();
  closeFeedDrawer();
});

test("opening again with the same payload is a no-op, so a re-render cannot loop", () => {
  reset();
  const same = payload();
  openFeedDrawer(same);
  let calls = 0;
  const unsubscribe = subscribeFeedDrawer(() => (calls += 1));
  openFeedDrawer(same);
  assert.equal(calls, 0);
  unsubscribe();
  closeFeedDrawer();
});

test("a changed question while open updates the payload", () => {
  reset();
  openFeedDrawer(payload());
  openFeedDrawer(payload({ question: "A new daily question" }));
  assert.equal(getFeedDrawerState().payload.question, "A new daily question");
  assert.equal(getFeedDrawerState().visible, true);
  closeFeedDrawer();
});

test("closing hides the drawer but keeps its payload, so the panel does not empty mid-slide", () => {
  reset();
  openFeedDrawer(payload());
  closeFeedDrawer();
  const state = getFeedDrawerState();
  assert.equal(state.visible, false);
  assert.equal(state.payload.userId, "user-1");
});

test("closing when already closed does not notify", () => {
  reset();
  let calls = 0;
  const unsubscribe = subscribeFeedDrawer(() => (calls += 1));
  closeFeedDrawer();
  assert.equal(calls, 0);
  unsubscribe();
});

test("unsubscribed listeners are not called", () => {
  reset();
  let calls = 0;
  const unsubscribe = subscribeFeedDrawer(() => (calls += 1));
  unsubscribe();
  openFeedDrawer(payload());
  assert.equal(calls, 0);
  closeFeedDrawer();
});

test("the root layout mounts the drawer once and reads it from the store", () => {
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /import \{ FeedDrawer \} from "@\/components\/feed\/FeedDrawer"/);
  assert.match(layout, /useFeedDrawer\(\)/);
  assert.match(layout, /onClose=\{closeFeedDrawer\}/);
});

test("the feed opens the drawer from its header, with its own data and focus handler", () => {
  const feed = read("../app/(tabs)/feed.tsx");
  assert.match(feed, /openFeedDrawer\(\{ userId, question: dailyQuestion, spotlight, onOpenPost: focusPost \}\)/);
  assert.match(feed, /const showDrawer = useCallback/);
});

test("the drawer keeps a Menu label and closes through the one ref-routed close path", () => {
  const drawer = read("../components/feed/FeedDrawer.tsx");
  assert.match(drawer, /accessibilityLabel="Menu"/);
  assert.match(drawer, /const requestClose = useCallback\(\(\) => onCloseRef\.current\(\), \[\]\)/);
});

test("the panel is already moving before any subscriber hears about the open", () => {
  /* THE FIX, IN ONE ASSERTION. The travel used to start in the drawer's own
     effect — after React had re-rendered the whole panel subtree — so on a busy
     thread the panel sat still, then crept out. The store now retargets the
     motion synchronously, on the tap's own turn, and only then notifies React. */
  reset();
  const order = [];
  const stopMotion = observeFeedDrawerMotion((visible) => order.push(`motion:${visible}`));
  const stopState = subscribeFeedDrawer(() => order.push("react"));

  openFeedDrawer(payload());
  assert.deepEqual(order, ["motion:true", "react"], "the motion is retargeted first");

  order.length = 0;
  closeFeedDrawer();
  assert.deepEqual(order, ["motion:false", "react"]);

  stopMotion();
  stopState();
});

test("the motion is retargeted only for a real change", () => {
  reset();
  const seen = [];
  const stop = observeFeedDrawerMotion((visible) => seen.push(visible));

  openFeedDrawer(payload());
  openFeedDrawer(payload());
  assert.deepEqual(seen, [true], "a re-render cannot restart the entrance");

  /* A payload refresh while the drawer is up is not a new open, and must not
     re-run the travel under the user's finger. */
  openFeedDrawer(payload({ question: "A different question" }));
  assert.deepEqual(seen, [true]);

  closeFeedDrawer();
  closeFeedDrawer();
  assert.deepEqual(seen, [true, false]);

  stop();
});

test("each open gets its own cycle, and a refresh does not", () => {
  reset();
  const before = getFeedDrawerState().openCount;
  openFeedDrawer(payload());
  assert.equal(getFeedDrawerState().openCount, before + 1, "the first open is the first cycle");
  openFeedDrawer(payload({ question: "Still open" }));
  assert.equal(getFeedDrawerState().openCount, before + 1, "a refresh while open is not a new cycle");
  closeFeedDrawer();
  openFeedDrawer(payload());
  assert.equal(getFeedDrawerState().openCount, before + 2, "and the next open is the next cycle");
});

