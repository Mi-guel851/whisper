/**
 * THE DRAWER'S TRAVEL: THE TAP STARTS IT, NOT A RENDER.
 *
 * The complaint this suite exists for: "it drags and lags before sliding out".
 * Two causes, both structural, both now pinned here —
 *
 *   1. the panel began moving in an effect, one React commit after the tap,
 *      and that commit re-rendered the entire panel subtree;
 *   2. the travel was a spring, which leaves rest at zero velocity, so even a
 *      perfectly-timed entrance opened with a creep instead of a movement.
 *
 * The numbers are RUN. The wiring is read: `lib/feedDrawerMotion.ts` imports
 * reanimated, which cannot be loaded in plain Node, so its correctness rests on
 * the pure plan in `feedDrawerMotionCore` plus the source pins below. There is
 * no device or emulator in this environment — nothing here claims a measured
 * frame time.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  DRAWER_PARK_FAR,
  DRAWER_ENTER_MS,
  DRAWER_EXIT_MS,
  DRAWER_REDUCED_MS,
  DRAWER_SCRIM_IN_MS,
  DRAWER_SCRIM_OUT_MS,
  drawerRestingX,
  planDrawerMotion,
} from "../lib/feedDrawerMotionCore.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const core = read("../lib/feedDrawerMotionCore.ts");
const motion = read("../lib/feedDrawerMotion.ts");
const store = read("../lib/feedDrawerStore.ts");
const drawer = read("../components/feed/FeedDrawer.tsx");
const layout = read("../app/_layout.tsx");
const discovery = read("../components/feed/FeedDiscovery.tsx");

/* --------------------------------------------------------------------- *
 * The numbers                                                           *
 * --------------------------------------------------------------------- */

test("the panel rests off-screen by exactly its own width", () => {
  assert.equal(drawerRestingX(true, 352), 0, "open is flush");
  assert.equal(drawerRestingX(false, 352), -352, "shut is one full panel off-screen");
  /* Shut with an unknown width parks FAR off-screen — never at 0, because 0
     is the open x and a shut panel standing there is the "drawer shows itself"
     glitch (fixed 2026-10-24). Broken and negative measurements park too. */
  assert.equal(drawerRestingX(false, 0), -DRAWER_PARK_FAR, "an unknown width parks the panel far off-screen");
  assert.equal(drawerRestingX(false, Number.NaN), -DRAWER_PARK_FAR, "and so does a broken measurement");
  assert.equal(drawerRestingX(false, -40), -DRAWER_PARK_FAR, "a negative width parks, never mirrors");
  assert.ok(DRAWER_PARK_FAR > 1366, "the park distance beats the widest device");
});

test("opening and closing are one plan with two directions", () => {
  const open = planDrawerMotion(true, 352, false);
  assert.deepEqual(open, {
    x: 0,
    scrim: 1,
    duration: DRAWER_ENTER_MS,
    scrimDuration: DRAWER_SCRIM_IN_MS,
  });

  const shut = planDrawerMotion(false, 352, false);
  assert.deepEqual(shut, {
    x: -352,
    scrim: 0,
    duration: DRAWER_EXIT_MS,
    scrimDuration: DRAWER_SCRIM_OUT_MS,
  });

  /* Reduced motion is a short tween for BOTH the panel and the veil. */
  assert.equal(planDrawerMotion(true, 352, true).duration, DRAWER_REDUCED_MS);
  assert.equal(planDrawerMotion(false, 352, true).duration, DRAWER_REDUCED_MS);
  assert.equal(planDrawerMotion(true, 352, true).scrimDuration, DRAWER_REDUCED_MS);
  assert.equal(planDrawerMotion(false, 352, true).scrimDuration, DRAWER_REDUCED_MS);
  assert.ok(DRAWER_REDUCED_MS < DRAWER_EXIT_MS && DRAWER_REDUCED_MS < DRAWER_ENTER_MS);

  /* Both directions are quick — a drawer that takes a third of a second to
     answer a tap is the thing being fixed here. */
  assert.ok(DRAWER_ENTER_MS <= 240, `entrance is ${DRAWER_ENTER_MS} ms`);
  assert.ok(DRAWER_EXIT_MS <= 240, `exit is ${DRAWER_EXIT_MS} ms`);
  /* The veil fades on its own per-direction clock (task 34): the old single
     260 ms outran both travels — still brightening after the panel landed,
     still dimming after it shut. In: 180–240 ms, out: 160–220 ms, and
     neither may outrun its own panel travel by more than a breath. */
  assert.ok(DRAWER_SCRIM_IN_MS >= 180 && DRAWER_SCRIM_IN_MS <= 240, `veil in is ${DRAWER_SCRIM_IN_MS} ms`);
  assert.ok(DRAWER_SCRIM_OUT_MS >= 160 && DRAWER_SCRIM_OUT_MS <= 220, `veil out is ${DRAWER_SCRIM_OUT_MS} ms`);
  assert.ok(DRAWER_SCRIM_IN_MS <= DRAWER_ENTER_MS + 20, "the veil lands with the panel");
  assert.ok(DRAWER_SCRIM_OUT_MS <= DRAWER_EXIT_MS + 20, "and leaves with it");
});

test("the travel uses the site's fast-out curve, not a spring's soft start", () => {
  assert.match(core, /export const DRAWER_EASE = \[0\.22, 1, 0\.36, 1\] as const;/);
  assert.match(core, /--ease-out-quint/);
  assert.match(core, /A spring leaves rest at zero/);
  assert.match(core, /starts at full speed/);
  assert.match(motion, /easing: Easing\.bezier\(\.\.\.DRAWER_EASE\)/);
  assert.match(motion, /duration: plan\.duration/);
  assert.match(motion, /duration: plan\.scrimDuration/);
  /* The web's spring is gone from the panel and from the motion module. */
  assert.doesNotMatch(motion, /withSpring|stiffness|damping/);
});

/* --------------------------------------------------------------------- *
 * Who starts it                                                         *
 * --------------------------------------------------------------------- */

test("the store retargets the motion on the tap's own turn, before React", () => {
  const open = store.slice(store.indexOf("export function openFeedDrawer"), store.indexOf("export function closeFeedDrawer"));
  const close = store.slice(store.indexOf("export function closeFeedDrawer"), store.indexOf("export function getFeedDrawerState"));
  for (const [name, body] of [
    ["open", open],
    ["close", close],
  ]) {
    const retarget = body.indexOf("retargetMotion(");
    const emit = body.indexOf("emit()");
    assert.ok(retarget > 0, `${name} must retarget the motion`);
    assert.ok(retarget < emit, `${name} must retarget the motion BEFORE React is notified`);
  }
  /* Only a real transition moves the panel: a payload refresh while it is up
     must not restart the travel under the user's finger. */
  assert.match(open, /if \(opening\) retargetMotion\(true\);/);
  assert.doesNotMatch(open, /count === 1|openCount \+ 1\);\s*\n\s*retargetMotion/);
  /* And the vehicle is a subscription, so the store never imports reanimated —
     its own tests run in plain Node. */
  assert.doesNotMatch(store, /react-native-reanimated/);
  assert.match(store, /export function observeFeedDrawerMotion/);
});

test("the motion module owns exactly one pair of values, created once per process", () => {
  assert.match(motion, /export const drawerSlide = makeMutable\(drawerRestingX\(false, 0\)\);/, "the slide is born shut, never at the open x");
  assert.match(motion, /export const drawerScrim = makeMutable\(0\);/);
  /* The third value is not travel: `drawerSeated` is the cold-start visibility
     gate (0 until the panel has been parked shut once, 1 forever after). It
     never animates and never moves the panel — with the slide now BORN parked
     far off-screen, the gate is the second lock keeping the first painted
     frame of a launch from ever showing the panel. */
  assert.match(motion, /export const drawerSeated = makeMutable\(0\);/);
  assert.match(motion, /if \(next > 0\) drawerSeated\.value = 1;/);
  assert.equal((motion.match(/makeMutable\(/g) ?? []).length, 3, "travel pair + the seated gate, no more");
  /* Registered at import: the drawer component imports this module, so the
     subscription exists long before any tap. */
  assert.match(motion, /observeFeedDrawerMotion\(runDrawerMotion\);/);
  /* Geometry and the OS preference are pushed in from the component, which is
     the only place that knows them. */
  assert.match(motion, /export function setDrawerPanelWidth/);
  assert.match(motion, /export function setDrawerReducedMotion/);
  assert.match(motion, /if \(!open\) drawerSlide\.value = drawerRestingX\(false, panelWidth\);/);
});

test("the drawer reads the travel and never starts it", () => {
  assert.match(drawer, /import \{\s*drawerScrim,\s*drawerSeated,\s*drawerSlide,\s*setDrawerPanelWidth,\s*setDrawerReducedMotion,\s*\} from "@\/lib\/feedDrawerMotion";/);
  assert.match(drawer, /opacity: drawerSeated\.value/, "the panel stays invisible until parked shut once");
  assert.match(drawer, /useLayoutEffect\(\(\) => \{\s*setDrawerPanelWidth\(panelWidth\);/);
  assert.match(drawer, /const scrimStyle = useAnimatedStyle\(\(\) => \(\{ opacity: drawerScrim\.value \}\)\);/);
  assert.match(drawer, /transform: \[\{ translateX: drawerSlide\.value \+ dragOffset\.value \}\]/);
  assert.match(drawer, /setDrawerPanelWidth\(panelWidth\)/);
  assert.match(drawer, /setDrawerReducedMotion\(reducedMotion\)/);

  /* NO entrance or exit animation may come back here: the values are not this
     component's to start. The one spring left is the drag release, which is
     the one gesture that should carry the finger's momentum. */
  assert.doesNotMatch(drawer, /withTiming\(/, "no tween may be started by the component");
  assert.equal((drawer.match(/withSpring\(/g) ?? []).length, 1);
  assert.match(drawer, /dragOffset\.value = withSpring\(0, SNAP_BACK\)/);
  assert.doesNotMatch(drawer, /ENTRY_SPRING|SCRIM_FADE|const slide = useSharedValue/);
  /* The swipe that dismisses still hands the panel over from the thumb. */
  assert.match(drawer, /drawerSlide\.value = drawerSlide\.value \+ dragOffset\.value;/);
});

test("nothing lands while the panel is still travelling", () => {
  /* The three requests fired on open used to resolve in the middle of the
     entrance, each re-rendering the whole panel subtree. They now wait for the
     travel to finish, and a close before then cancels them. */
  const effect = drawer.slice(drawer.indexOf("NOTHING LANDS WHILE THE PANEL IS STILL TRAVELLING"));
  assert.match(effect, /const timer = setTimeout\(\(\) => \{/);
  assert.match(effect, /\}, DRAWER_ENTER_MS\);/);
  assert.match(effect, /return \(\) => \{\s*alive = false;\s*clearTimeout\(timer\);/);
  const timerAt = effect.indexOf("const timer = setTimeout");
  /* Identity, the badge and the balance are already in the account store
     before the tap, so the only request left is the creator entitlement — and
     it still waits for the panel's travel. */
  assert.ok(effect.indexOf("checkCreatorAccessCached(userId)") > timerAt);
  assert.match(drawer, /const account = useAccount\(userId\);/);
  assert.doesNotMatch(effect, /fetchProfile\(|fetchWallet\(|fetchProfileVerified\(/);
});

test("the spark card restarts inside the tap's own commit — without a remount", () => {
  /* The cycle still comes from the store, so it lands in the commit the tap
     already causes. But the card is NO LONGER keyed per open (task 36): a
     key remount rebuilt the whole subtree mid-slide — the blink the owner
     reported. The cycle now resets the card's frame clock in place and
     starts the skeleton-on-open loading pass. */
  assert.match(layout, /const \{ visible, payload, openCount \} = useFeedDrawer\(\);/);
  assert.match(layout, /openCycle=\{openCount\}/);
  assert.doesNotMatch(drawer, /key=\{openCycle\}/);
  assert.match(drawer, /openCycle=\{openCycle\}/);
  assert.match(drawer, /loading=\{cardLoading\}/);
  assert.match(discovery, /clockBase\.value = null;\s*\n\s*clock\.value = 0;\s*\n\s*\}, \[openCycle/);
  assert.doesNotMatch(drawer, /openId|setOpenId/);
});
