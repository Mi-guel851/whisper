import { readFileSync as readCurrentFile } from "node:fs";
/**
 * TASK-32 — device-report regressions: chat frost, feed refresh discipline,
 * feed fling speed. All three came from a real Android device (2026-10-27):
 *
 *   1. the hold-menu backdrop read as a BLACK WALL — the conversation must
 *      stay visible under the frost, defocused, never deleted;
 *   2. the public feed refreshed itself while the reader scrolled — refresh
 *      belongs to the pull-release and to opening the feed empty, nowhere
 *      else, and a radio blip must never blank the timeline;
 *   3. flings re-rendered every mounted row — row props must be stable
 *      between dependency changes, and the list must pre-render ahead of
 *      the thumb.
 */
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const blur = read("../lib/blur.ts");
const menu = read("../components/chat/MessageActionMenu.tsx");
const feed = read("../screens/feed/PublicFeedScreen.tsx");

/* ===================================================================== *
 * 1. The frost mutes the conversation, it does not delete it            *
 * ===================================================================== */

test("the context wash is gentle enough to read the chat through", () => {
  /* Scoped to contextScrim: popupScrim is the Modal-window wash and is
     deliberately stronger (no real blur survives a native Modal). */
  const scoped = blur.slice(blur.indexOf("export function contextScrim"));
  const dark = scoped.match(/return isDark \? "rgba\(2,2,10,(0\.\d+)\)" : "rgba\(22,23,44,(0\.\d+)\)";/);
  assert.ok(dark, "contextScrim keeps its two-theme wash");
  assert.ok(Number(dark[1]) <= 0.34, `dark wash ${dark[1]} must stay under a third or the chat blacks out`);
  assert.ok(Number(dark[2]) <= 0.2, `light wash ${dark[2]} must stay subtle`);
});

test("the backdrop blur stays a defocus, not a privacy wall", () => {
  const intensity = Number(menu.match(/const CONTEXT_BLUR_INTENSITY = (\d+);/)[1]);
  assert.ok(intensity <= 50, `intensity ${intensity} would mash the transcript into soup`);
  /* Gentle by design: the menu's scrim carries the dim, and the frost only has
     to be perceptible — 14 is the current, documented pass. */
  assert.ok(intensity >= 10, "and it must still read as frost, not as a dim");
  /* One full-screen capture: the looping emoji inside the pill must not make
     the native blur re-sample the whole window on every frame. */
  assert.match(menu, /autoUpdate=\{false\}/);
  assert.doesNotMatch(menu, /blurReductionFactor=\{BLUR_REDUCTION\}/);
});

test("Android's backdrop tint is a veil, not a wall", () => {
  /* SDK 57: the tint doubles as an overlay whose alpha scales with
     intensity — `dark` x0.69 was the black wall, plain `default` x0.44
     white was the white one. Over a real capture the gentle members read
     as frost: ultra-thin dark material at night, `default` by day. */
  assert.match(menu, /Platform\.OS === "android"\s*\? "systemUltraThinMaterialDark"\s*: GLASS\.tint/);
  /* The pill and card are opaque controls, not a second backdrop pass. */
  const pill = menu.slice(menu.indexOf("const pill ="), menu.indexOf("const card ="));
  const card = menu.slice(menu.indexOf("const card ="), menu.indexOf("if (!mounted)"));
  for (const [name, source] of [["pill", pill], ["card", card]]) {
    assert.doesNotMatch(source, /<BlurView/, `${name} keeps no live blur`);
  }
});

test("the backdrop frosts the REAL conversation, not the static canvas", async () => {
  /* The Android engine only samples an explicit BlurTargetView. The ambient
     one holds the static themed wallpaper — frosting it was the uniform
     wash on device. The conversation screen must wrap its own content and
     hand the ref to the menu, with the menu OUTSIDE the wrap so the frost
     never ghosts a blurred copy of itself. */
  const convo = read("../app/conversation.tsx");
  assert.match(convo, /<BlurTargetView ref=\{contentBlurTarget\} style=\{styles\.blurTargetScreen\} collapsable=\{false\}>/);
  const wrapClose = convo.indexOf("</BlurTargetView>");
  const menuMount = convo.indexOf("<LazyMessageActionMenu");
  assert.ok(wrapClose > 0 && menuMount > wrapClose,
    "the menu mounts after the target wrap closes — no self-sampling");
  assert.match(convo, /blurTarget=\{contentBlurTarget\}/);
  assert.match(menu, /blurTarget\?: BlurTargetRef;/);
  assert.match(menu, /blurTarget=\{blurTarget\}\s*blurMethod=\{BLUR_METHOD\}/);
});

/* ===================================================================== *
 * 2. Refresh belongs to the pull and to the open — nowhere else         *
 * ===================================================================== */

test("a radio blip can never blank the timeline mid-scroll", () => {
  assert.match(feed, /data=\{!skeletonScreen \? rankedPosts : \[\]\}/);
  assert.doesNotMatch(feed, /data=\{online && /, "the online flag must not gate the rows");
  /* The reconnect panel is an EMPTY-list state only. */
  assert.match(feed, /\) : !online \? \(/);
});

test("reconnect reconciles silently instead of re-dealing the feed", () => {
  assert.doesNotMatch(feed, /useReconnect\(useCallback\(\(\) => \{ void load\(\{ reset: true \}\); \}, \[load\]\)\)/);
  assert.match(feed, /RECONNECT ≠ REFRESH/);
  assert.match(feed, /if \(postsRef\.current\.length === 0\) \{\n      void openReload\(\);\n      return;\n    \}/);
  assert.match(feed, /void fetchAllNewerPosts\(query, cursor,/);
});

test("pull-release and online re-entry refresh while pagination waits for the reset layout", async () => {
const source = readCurrentFile(new URL("../screens/feed/PublicFeedScreen.tsx", import.meta.url), "utf8");
assert.match(source, /const recentOwnPost = hasRecentOwnPost\(\)/); assert.match(source, /if \(!didOpen\.current \|\| !hasRows\)/); assert.match(source, /else if \(!recentOwnPost && isOnline\(\)\) quietSyncRef\.current\(\)/); assert.match(source, /onRefresh=\{\(\) => void refreshFeed\(\)\}/);
});

/* ===================================================================== *
 * 3. A fling must not re-render the window                              *
 * ===================================================================== */

test("row props are built once per dependency change, not per render", () => {
  assert.match(feed, /const threadDataById = useMemo\(\(\) => \{/);
  assert.match(feed, /threadData=\{threadDataById\[item\.id\] \?\? EMPTY_THREAD_DATA\}/);
  assert.doesNotMatch(feed, /threadData=\{\(threads\[item\.id\] \?\? EMPTY_THREAD\)\.map/,
    "the inline per-reply map is gone — it re-rendered every mounted row");
});

test("the list pre-renders ahead of the thumb and pages before the dust", () => {
  const buffers = [...read("../lib/feedPerformance.ts").matchAll(/drawDistance: (\d+)/g)].map(match => Number(match[1]));
  assert.match(feed, /drawDistance=\{FEED_BUDGET.drawDistance\}/);
  const threshold = Number(feed.match(/onEndReachedThreshold=\{([\d.]+)\}/)?.[1]);
  assert.ok(buffers.length === 3 && buffers.every(buffer => buffer >= 300 && buffer <= 900), "render buffer stays within the image budget");
  assert.ok(threshold >= 0.5 && threshold <= 2, "paging begins before reaching the last visible row");
});

