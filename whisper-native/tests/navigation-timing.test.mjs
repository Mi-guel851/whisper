import { readFileSync as readCurrentFile } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const layout = read("../app/_layout.tsx");
const popupAnim = read("../lib/popupAnim.ts");
const tabsLayout = read("../app/(tabs)/_layout.tsx");
const feedTab = read("../app/(tabs)/feed.tsx");
const dmsTab = read("../app/(tabs)/dms.tsx");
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
  assert.match(transitions, /MODAL_TRANSITION = \{[\s\S]*?animation: "slide_from_bottom",\s*animationDuration: 180/);
  assert.match(transitions, /FADE_TRANSITION = \{[\s\S]*?animation: "fade",\s*animationDuration: 120/);
  assert.match(layout, /PROTECTED_TRANSITION/);
  assert.match(layout, /MODAL_TRANSITION/);
  assert.match(layout, /PUSH_TRANSITION/);
  assert.match(layout, /FADE_TRANSITION/);
  assert.doesNotMatch(layout, /animationDuration:\s*(?!120|180|220)\d+/);
});

test("noncritical tab focus refreshes wait behind the tab-press idle-work hold", () => {
  /* The hold lives in the tab work gate now: the dock begins it on press and
     releases it on the next committed frame, instead of pausing for a fixed
     250ms from the layout. Same 250ms fallback, tied to a frame. */
  assert.match(tabsLayout, /createTabWorkGate\(\)/);
  assert.match(tabsLayout, /workGate\.current\?\.begin\(\)/);
  assert.match(tabsLayout, /workGate\.current\?\.committed\(\)/);
  assert.match(read("../lib/tabWorkGate.ts"), /pauseUiWork\("tab-press", 250\)/);
  assert.match(feedTab, /const task = scheduleUiWork\(\(\) => \{[\s\S]*?previewRefreshRef\.current\(\)[\s\S]*?fetchSpotlight\(\)/);
  assert.match(feedTab, /const task = scheduleUiWork\(\(\) => \{[\s\S]*?fetchUnreadCount\(userId\)/);
  assert.match(dmsTab, /const task = scheduleUiWork\(\(\) => \{[\s\S]*?refreshBadges\(userId\)[\s\S]*?void load\(\)/);
  assert.match(profileTab, /const task = scheduleUiWork\(\(\) => \{[\s\S]*?void load\(\)/);
});

test("popups use shared fast springs and guarded finite reduced-motion exits", async () => {
const source = readCurrentFile(new URL("../lib/popupAnim.ts", import.meta.url), "utf8");
assert.match(source, /withSpring\(visible \? 1 : 0, SPRINGS\.sheet, done\)/); assert.match(source, /withTiming\(visible \? 1 : 0, \{ duration: MOTION_OPACITY_MS \}, done\)/); assert.match(source, /ticket === generation\.current && !desired\.current/);
});
