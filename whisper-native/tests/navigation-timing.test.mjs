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
  assert.match(tabsLayout, /pauseUiWork\("tab-press", 250\)/);
  assert.match(feedTab, /const task = scheduleUiWork\(\(\) => \{[\s\S]*?preview\.refresh\(\)[\s\S]*?fetchSpotlight\(\)/);
  assert.match(feedTab, /const task = scheduleUiWork\(\(\) => \{[\s\S]*?fetchUnreadCount\(userId\)/);
  assert.match(dmsTab, /const task = scheduleUiWork\(\(\) => \{[\s\S]*?refreshBadges\(userId\)[\s\S]*?void load\(\)/);
  assert.match(profileTab, /const task = scheduleUiWork\(\(\) => \{[\s\S]*?void load\(\)/);
});

test("popup sheets stay at their 110/90ms floor", () => {
  assert.match(popupAnim, /export const POPUP_OPEN_MS = 110;/);
  assert.match(popupAnim, /export const POPUP_CLOSE_MS = 90;/);
});
