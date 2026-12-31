import { readFileSync as readCurrentFile } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const layout = read("../app/_layout.tsx");
const popupAnim = read("../lib/popupAnim.ts");
const tabsLayout = read("../app/(tabs)/_layout.tsx");
const feedTab = read("../app/(tabs)/feed.tsx");
const dmsTab = read("../screens/InboxScreen.tsx");
const profileTab = read("../screens/profile/ProfileScreen.tsx");

/* ------------------------------------------------------------------ */
/* Global transition timing                                            */
/*                                                                     */
/* Fades have no travel distance, so they can be near-instant (100ms). */
/* Slides cover real distance: below ~150ms a full-height slide reads  */
/* as a jump/flicker instead of motion, so modal slides sit at 160ms   */
/* and pushes at 200ms. Popup sheets are already at their floor.       */
/* ------------------------------------------------------------------ */

test("navigation uses the centralized native transition timings", () => {
  const transitions = read("../lib/transitions.ts");
  assert.match(transitions, /PUSH_TRANSITION = \{[\s\S]*?animation: "slide_from_right",\s*animationDuration: 220/);
  assert.match(transitions, /FAST_ANDROID_PUSH_TRANSITION = \{[\s\S]*?animation: "fade"/);
  assert.match(transitions, /MODAL_TRANSITION = \{[\s\S]*?animation: "fade",\s*animationDuration: 120/);
  assert.match(transitions, /FADE_TRANSITION = \{[\s\S]*?animation: "fade",\s*animationDuration: 120/);
  assert.match(layout, /PROTECTED_TRANSITION/);
  assert.match(layout, /MODAL_TRANSITION/);
  assert.match(layout, /PUSH_TRANSITION/);
  assert.match(layout, /FADE_TRANSITION/);
  assert.doesNotMatch(layout, /animationDuration:\s*(?!120|180|220)\d+/);
});

test("noncritical tab focus refreshes wait behind the tab-press idle-work hold", () => {
  /* THE HOLD MOVED OUT OF THE PRESS PATH.
   *
   * It used to live in the dock: `createTabWorkGate` paused idle work the
   * instant a tab was pressed, and released it on the next committed frame —
   * because the switch itself waited for JS, so background work could steal the
   * frame the user was staring at.
   *
   * The native tab bar removed that window: the OS swaps the scene before JS is
   * involved, so there is no press-triggered pause to begin. Each tab still
   * defers its own noncritical refreshes through `scheduleUiWork` (asserted
   * below), and the gate itself — with its 250ms frame-tied fallback — stays in
   * `lib/tabWorkGate.ts` for `openTab` callers that move between tabs
   * programmatically. */
  assert.doesNotMatch(tabsLayout, /createTabWorkGate\(\)/);
  assert.match(tabsLayout, /<NativeTabs/);
  assert.match(read("../lib/tabWorkGate.ts"), /pauseUiWork\("tab-press", 250\)/);
  assert.match(feedTab, /const task = scheduleUiWork\(\(\) => \{[\s\S]*?previewRefreshRef\.current\(\)[\s\S]*?fetchSpotlight\(\)/);
  /* The bell count comes from the badge store now: the focus task refreshes
     badges (TTL-gated) instead of duplicating the unread fetch. */
  assert.match(feedTab, /const task = scheduleUiWork\(\(\) => \{[\s\S]*?refreshBadges\(userId\)/);
  assert.doesNotMatch(feedTab, /fetchUnreadCount/);
  assert.match(dmsTab, /const task = scheduleUiWork\(\(\) => \{[\s\S]*?refreshBadges\(userId\)[\s\S]*?void load\(\)/);
  assert.match(profileTab, /const task = scheduleUiWork\(\(\) => \{[\s\S]*?void load\(\)/);
});

test("popups use shared fast springs and guarded finite reduced-motion exits", async () => {
const source = readCurrentFile(new URL("../lib/popupAnim.ts", import.meta.url), "utf8");
assert.match(source, /withSpring\(visible \? 1 : 0, visible \? MOTION\.spatial\.default : MOTION\.spatial\.fast, done\)/); assert.match(source, /withTiming\(visible \? 1 : 0, MOTION_TIMING\.reduced, done\)/); assert.match(source, /ticket === generation\.current && !desired\.current/);
});
