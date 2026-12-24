/**
 * Notification counts and the bell pop-up on the web app.
 *
 * Two reports from the live web dashboard:
 *
 *   1. "Notification counts are squeezing and not visible." Body inherits
 *      `line-height: 1.45rem` (23.2px). A count chip that is only 16-20px tall
 *      with 8-10px digits inherits that line box, so the numerals sink onto or
 *      past the bottom rim of the circle and read as clipped ("9+" looked like
 *      a cut-off "6"). Every count chip on the web app now shares one global
 *      `line-height: 1` / `flex: none` contract, and the dashboard bell chip is
 *      large enough for "9+" to sit centred with breathing room.
 *
 *   2. "Clicking the notification icon from the dashboard doesn't load the
 *      pop-up; it just cuts and stops at the top." `live-chrome.css` puts
 *      `backdrop-filter: blur(14px)` on `.dashboard-shell .dashboard-topbar`,
 *      which makes the ~60px bar a containing block for `position: fixed`
 *      descendants. The bell's mobile bottom sheet anchored to the bar instead
 *      of the viewport, so most of it was off the top of the screen. The panel
 *      and scrim are now portalled to document.body and positioned with fixed
 *      viewport coordinates measured from the bell button.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const rule = (css, selector) => {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const bodies = [];
  for (const match of clean.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    const selectors = match[1].split(",").map((part) => part.trim());
    if (selectors.includes(selector)) bodies.push(match[2]);
  }
  assert.ok(bodies.length > 0, `CSS rule ${selector} not found`);
  return bodies.join("\n");
};

const css = read("app/globals.css");
const bell = read("components/NotificationBell.tsx");
const topbar = read("components/dashboard/DashboardTopbar.tsx");
const sidebar = read("components/dashboard/DashboardSidebar.tsx");
const bottomNav = read("components/BottomNavigation.tsx");
const tabs = read("components/SegmentedTabs.tsx");
const chatRow = read("components/inbox/ChatRow.tsx");
const chatPage = read("app/chat/[conversationId]/page.tsx");

test("one global contract keeps every notification count legible", () => {
  const shared = rule(css, ".notification-count");
  assert.match(shared, /line-height:\s*1;/);
  assert.match(shared, /flex:\s*none;/);
  assert.match(shared, /font-variant-numeric:\s*tabular-nums;/);
  assert.match(shared, /white-space:\s*nowrap;/);

  /* Each count surface opts into the shared class. */
  for (const [name, source] of Object.entries({ bell, topbar, sidebar, bottomNav, tabs, chatRow, chatPage })) {
    assert.match(source, /notification-count/, `${name} uses the shared badge contract`);
  }

  /* The dashboard bell chip specifically: legible font, enough height for a
     two-character "9+", and a line-height that matches its box. */
  const bellChip = rule(css, ".dashboard-top-action > span");
  assert.match(bellChip, /height:\s*1\.25rem;/);
  assert.match(bellChip, /font-size:\s*0\.68rem;/);
  assert.match(bellChip, /line-height:\s*1;/);
  assert.match(bellChip, /font-variant-numeric:\s*tabular-nums;/);
  assert.match(rule(css, ".dashboard-side-badge"), /line-height:\s*1;/);
  assert.match(rule(css, ".app-tabbar-count"), /line-height:\s*1;/);
  assert.match(rule(css, ".chat-row-unread-badge"), /line-height:\s*1;/);
  assert.match(tabs, /leading-none/);
  assert.match(chatPage, /leading-none/);
});

test("the notification pop-up is portalled out of the frosted topbar", () => {
  assert.match(bell, /createPortal\(/);
  assert.match(bell, /document\.body/);
  assert.match(bell, /getBoundingClientRect\(\)/);
  assert.match(bell, /--notif-bell-top/);
  assert.match(bell, /--notif-bell-right/);
  assert.match(bell, /panelRef/);
  assert.match(bell, /wrapRef\.current\?\.contains\(target\) \|\| panelRef\.current\?\.contains\(target\)/);

  const panel = rule(css, ".notif-bell-panel");
  assert.match(panel, /position:\s*fixed;/);
  assert.match(panel, /top:\s*var\(--notif-bell-top/);
  assert.match(panel, /right:\s*var\(--notif-bell-right/);
  assert.match(panel, /z-index:\s*120;/);
  assert.match(rule(css, ".notif-bell-scrim"), /z-index:\s*119;/);
  assert.doesNotMatch(css, /\.dashboard-topbar:has\(\.notif-bell-panel\)/);

  /* The mobile bottom sheet overrides the desktop anchor vars. */
  const mobile = css.slice(css.indexOf("@media (max-width: 44rem) {\n  .notif-bell-scrim"));
  assert.ok(mobile.includes("top: auto;"), "mobile sheet ignores the desktop anchor");
  assert.ok(mobile.includes("bottom: 0;"), "mobile sheet sits at the viewport bottom");
});

console.log("notification-badges-and-popup: ok");
