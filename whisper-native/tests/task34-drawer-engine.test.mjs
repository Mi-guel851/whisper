/**
 * TASK-34 — the X-style feed drawer: deterministic lifecycle, open with no
 * network in the tap, frost that samples the live app, and a clock that only
 * ticks while the drawer is up. Every pin here is a verified root cause of a
 * device report, not an aesthetic preference:
 *
 *   1. "opens partially, flashes, no stable drawer" — an interrupted
 *      first-open fetch stranded `gathering` at true, so every later open
 *      showed a skeleton over an account the store already held;
 *   2. "retrieves information before displaying" — the whole panel was
 *      gated on the account store, and the tap itself fired a duplicate
 *      spotlight request that re-rendered the panel mid-slide;
 *   3. "accidental dismissal / unpredictable" — the layer stopped
 *      intercepting the instant `visible` flipped, so the second tap of a
 *      double-tap fell through to the feed under the sliding panel;
 *   4. the frost sampled the static ambient canvas (the chat menu's
 *      flat-wash lesson) and the discovery card's frame clock ran for the
 *      app's whole lifetime, open or not.
 */
import { loadStripped } from "./helpers/load-stripped.mjs";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const drawer = read("../components/feed/FeedDrawer.tsx");
const layout = read("../app/_layout.tsx");
const discovery = read("../components/feed/FeedDiscovery.tsx");
const feed = read("../app/(tabs)/feed.tsx");
const publicFeed = read("../screens/feed/PublicFeedScreen.tsx");
const core = read("../lib/feedDrawerMotionCore.ts");

/* ===================================================================== *
 * 1. The skeleton can never strand                                      *
 * ===================================================================== */

test("an interrupted cold open cannot strand the skeleton flag", () => {
  /* Both reset paths: shut-with-flag (the interrupted race) and
     open-with-answer (the store caught up while the flag was stuck). */
  const resets = drawer.match(/setGathering\(\(was\) => \(was \? false : was\)\);/g) ?? [];
  assert.equal(resets.length, 2, "gathering resets on the shut path and the hasAnswer path");
});

test("only the identity head waits on the network — the shell never does", () => {
  assert.match(drawer, /const identityBlank = !identityReady \|\| gathering;/);
  assert.match(drawer, /\{identityBlank \? \(\s*\n\s*<FeedDrawerHeadSkeleton \/>/);
  /* The six destinations, the question and the cards sit OUTSIDE the gate:
     the head ternary closes before the discovery block begins. */
  const gate = drawer.indexOf("<FeedDrawerHeadSkeleton />");
  const gateClose = drawer.indexOf(")}", gate);
  const discoveryBlock = drawer.indexOf('<View style={styles.discovery} testID="discovery">');
  const nav = drawer.indexOf('<View style={styles.nav} testID="nav">');
  assert.ok(gateClose < discoveryBlock && discoveryBlock < nav,
    "discovery and nav render unconditionally, after the head gate closes");
  assert.doesNotMatch(drawer, /<FeedDrawerSkeleton \/>/,
    "the whole-panel skeleton must never replace the shell again");
});

/* ===================================================================== *
 * 2. The tap carries no network                                         *
 * ===================================================================== */

test("neither host fetches in the tap that opens the drawer", () => {
  for (const [name, host] of [["feed tab", feed], ["public feed", publicFeed]]) {
    const start = host.indexOf("const showDrawer = useCallback(() => {");
    const end = host.indexOf("}, [userId, dailyQuestion, spotlight, focusPost", start);
    const body = host.slice(start, end);
    assert.ok(start > 0 && end > start, `${name} keeps its showDrawer`);
    assert.doesNotMatch(body, /fetchSpotlight|hydrateAccount|await|fetch/,
      `${name}: the open must be one synchronous store call`);
    assert.match(body, /openFeedDrawer\(\{ userId, question: dailyQuestion, spotlight, onOpenPost: focusPost \}\)/);
  }
  /* The spotlight reads that remain are guarded against rejections. */
  for (const [name, host] of [["feed tab", feed], ["public feed", publicFeed]]) {
    const unguarded = host.match(/fetchSpotlight\(\)\.then\([^)]*\)(?:\.then\([^)]*\))*;/g) ?? [];
    assert.deepEqual(unguarded, [], `${name}: every spotlight read carries a catch`);
  }
});

/* ===================================================================== *
 * 3. One deterministic lifecycle                                        *
 * ===================================================================== */

test("the layer intercepts while open, passes touches through during the exit", () => {
  /* Open flip: engaged is set DURING render, so the first frame of the open
     already intercepts — no second commit on the tap's frame. */
  assert.match(drawer, /const engaged = visible \|\| motionPhase !== "closed";/);
  assert.match(drawer, /pointerEvents=\{visible \? "auto" : "none"\} style=\{\[styles\.layer, !engaged && \{ display: "none" \}\]\}/);
  /* Exit: navigation pushes in parallel with the slide-out (phase 2), so
     the layer stops swallowing taps when closing starts — the destination
     is live under the departing panel, which stays displayed until the
     travel seats. */
  assert.doesNotMatch(drawer, /DRAWER_EXIT_MS \+ 80/);
  assert.match(drawer, /subscribeDrawerMotion, drawerMotionPhase/);
  /* The panel and its rows gate on `visible`, so a nav destination fires
     exactly once and cannot be re-pressed mid-exit. */
  assert.match(drawer, /pointerEvents=\{visible \? "auto" : "none"\}\s*\n\s*accessibilityViewIsModal=\{visible\}/);
  /* One source of truth: the store's `visible` — no local open state. */
  assert.doesNotMatch(drawer, /const \[(isOpen|open|drawerOpen), set/);
  assert.doesNotMatch(drawer, /<Modal|onShow=|setMounted|mountedRef/);
});

test("a rapid open/close barrage lands on exactly one answer", async () => {
  /* The executable half of the lifecycle: 20 consecutive cycles against the
     real store, then the duplicate transitions that used to double-animate
     or strand state. */
  const store = loadStripped(new URL("../lib/feedDrawerStore.ts", import.meta.url), { react: {} }, ["subscribeFeedDrawer", "openFeedDrawer", "closeFeedDrawer", "getFeedDrawerState"]);
  const payload = { userId: "u1", question: "q", spotlight: null };
  let notifications = 0;
  const off = store.subscribeFeedDrawer(() => {
    notifications += 1;
  });

  for (let cycle = 0; cycle < 20; cycle += 1) {
    store.openFeedDrawer(payload);
    assert.equal(store.getFeedDrawerState().visible, true, `cycle ${cycle}: open`);
    assert.equal(store.getFeedDrawerState().openCount, cycle + 1, `cycle ${cycle}: exactly one open counted`);
    store.closeFeedDrawer();
    assert.equal(store.getFeedDrawerState().visible, false, `cycle ${cycle}: shut`);
    /* The payload survives the shut so the panel never empties mid-slide. */
    assert.equal(store.getFeedDrawerState().payload.userId, "u1");
  }

  /* A duplicate dismissal is a no-op — no notify, no second travel. */
  const before = notifications;
  store.closeFeedDrawer();
  store.closeFeedDrawer();
  assert.equal(notifications, before, "a duplicate dismissal must not notify");

  /* A duplicate open while up (a re-render's callback, a nervous thumb on a
     host that leaves the trigger reachable) must not re-run the entrance. */
  store.openFeedDrawer(payload);
  const openAt = notifications;
  store.openFeedDrawer(payload);
  assert.equal(notifications, openAt, "the same open again costs nothing");
  assert.equal(store.getFeedDrawerState().visible, true);

  /* An interruption mid-flight: close lands while the open is 'travelling'. */
  store.closeFeedDrawer();
  assert.equal(store.getFeedDrawerState().visible, false);
  store.openFeedDrawer(payload);
  assert.equal(store.getFeedDrawerState().visible, true);
  store.closeFeedDrawer();
  assert.equal(store.getFeedDrawerState().visible, false);
  off();
});

test("the single tap still moves the panel before React hears about it", () => {
  /* Task-34 must not undo the synchronous retarget: store -> motion -> emit. */
  const store = read("../lib/feedDrawerStore.ts");
  assert.match(store, /if \(opening\) retargetMotion\(true\);\s*\n\s*emit\(\);/);
  assert.match(core, /scrimDuration: reducedMotion/);
});

/* ===================================================================== *
 * 4. Frost over the LIVE app, and a clock that rests                    *
 * ===================================================================== */

test("the drawer overlay lives inside every provider it reads", () => {
  /* THE BUILD-KILLER, PINNED (task 35): hoisting the overlay out of the
     paystack ternary once parked it AFTER </ToastProvider>, and FeedDrawer's
     useToast() threw on frame one — "Whisper hit a bump" on every launch of
     that build. The overlay may leave the ternary; it may never leave the
     providers. */
  const overlay = layout.indexOf("<FeedDrawerOverlay />");
  assert.ok(overlay > 0, "the overlay mounts once");
  for (const provider of ["SessionProvider", "ToastProvider", "KeyboardShift", "GlobalWhispersAiProvider"]) {
    const open = layout.indexOf(`<${provider}>`);
    const close = layout.indexOf(`</${provider}>`);
    assert.ok(open > -1 && open < overlay && overlay < close,
      `${provider} must wrap the drawer overlay`);
  }
});

test("the panel is one opaque surface — nothing to arrive late (task 36)", () => {
  /* Root layout: one BlurTargetView around the real screens, and the drawer
     mounted OUTSIDE it. The wrap stays for the surfaces that DO frost (the
     chat menu veil, task 33); the drawer itself no longer samples it. */
  assert.match(layout, /const appContentTarget = useRef<View \| null>\(null\);/);
  assert.match(layout, /<BlurTargetView\s+ref=\{appContentTarget\}\s+style=\{styles\.root\}\s+collapsable=\{false\}\s*>/);
  const wrapClose = layout.indexOf("</BlurTargetView>", layout.indexOf("appContentTarget} style"));
  const overlayMount = layout.indexOf("<FeedDrawerOverlay />");
  assert.ok(overlayMount > wrapClose, "the drawer mounts after the content target closes");
  /* Exactly one overlay mount — the paystack ternary must not carry copies. */
  assert.equal((layout.match(/<FeedDrawerOverlay/g) ?? []).length, 1);
  /* The 2026-10-27 ruling: the drawer is navigation chrome, not a peek at
     the feed. The engaged-gated GlassSurface frost mounted a beat after the
     tap and its Android capture resolved a beat later still — the panel
     "glitched before it came out". The panel now paints the theme's solid
     surface token from frame one: no blur promise anywhere in the drawer. */
  assert.match(drawer, /surface: \{ flex: 1, backgroundColor: t\.surface \},/);
  assert.doesNotMatch(drawer, /GlassSurface|blurTarget|GLASS_LEVELS|styles\.wash/,
    "no frost, no target plumbing, no wash — one opaque paint");
});

test("the panel is a premium surface: rounded right edge, rim, sanctioned lift", () => {
  const tokens = read("../components/feed/drawerTokens.ts");
  assert.match(tokens, /export const DRAWER_CORNER = 28;/);
  assert.match(drawer, /borderTopRightRadius: DRAWER_CORNER,\s*\n\s*borderBottomRightRadius: DRAWER_CORNER,\s*\n\s*overflow: "hidden",\s*\n\s*\.\.\.popupShadow\(\),/);
  assert.match(drawer, /<InsetRim color=\{t\.rim\} radius=\{DRAWER_CORNER\} \/>/);
});

test("the discovery clock ticks only while the drawer is up", () => {
  assert.match(discovery, /frames\.setActive\(active && !reducedMotion\);/);
  assert.match(drawer, /active=\{settledOpen\}/);
});

