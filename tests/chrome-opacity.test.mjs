/**
 * Chrome never lets the page read through it.
 *
 * The report: on a phone browser, scrolled down the dashboard, the hero's
 * eyebrow ("YOUR LITTLE CORNER OF WHISPER") and the streak chip were visible
 * *through* the app bar, and the feed's tabs showed under the floating bottom
 * dock. Both are fixed — the bar is opaque in both themes and says so when the
 * page has moved, and the dock is the phone app's own opaque, full-bleed
 * surface.
 *
 * These read source, not pixels: the failure mode was a material choice, so
 * the guard is on the material.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const css = read("../app/globals.css");
const topbar = read("../components/dashboard/DashboardTopbar.tsx");
const nav = read("../components/BottomNavigation.tsx");

const rule = (selector) => {
  const start = css.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `Missing ${selector}`);
  return css.slice(start, css.indexOf("}", start) + 1);
};

test("the app bar is opaque in both themes, with no backdrop sampling", () => {
  const bar = rule(".dashboard-topbar");
  assert.match(bar, /background: var\(--theme-bg\);/);
  assert.match(bar, /background-color: var\(--theme-bg\);/);
  assert.match(bar, /backdrop-filter: none;/);
  assert.match(bar, /-webkit-backdrop-filter: none;/);
  /* `--theme-bg` is opaque in both palettes — pinned so a future tint cannot
     turn the one always-under-scrolling-content surface translucent. */
  assert.match(css, /--theme-bg:\s+#000000;/);
  assert.match(css, /--theme-bg:\s+#f2f4fb;/);
});

test("a scrolled bar lifts off the page by its edge, not by its fill", () => {
  assert.match(css, /\.dashboard-topbar\[data-scrolled="true"\] \{\n  box-shadow:/);
  assert.match(topbar, /data-scrolled=\{scrolled \? "true" : "false"\}/);
  assert.match(topbar, /window\.addEventListener\("scroll", read, \{ passive: true \}\)/);
  assert.match(topbar, /window\.scrollY > 4/);
});

test("the dock is solid, so nothing slides visibly past or under it", () => {
  const bar = rule(".app-tabbar");
  assert.match(bar, /background: var\(--nav-surface\);/);
  assert.match(bar, /backdrop-filter: none;/);
  /* The surface itself cannot be translucent: the token is a colour. */
  assert.match(bar, /--nav-surface: #111114;/);
  assert.match(rule(':root[data-theme="light"] .app-tabbar'), /--nav-surface: #ffffff;/);
  /* Full-bleed: no radius and no floating side margins left over. */
  assert.doesNotMatch(bar, /border-radius/);
  assert.doesNotMatch(bar, /margin-inline/);
  assert.match(nav, /fixed inset-x-0 bottom-0/);
});

test("no chrome surface reintroduces a blur over scrolling content", () => {
  const chrome = css.slice(
    css.indexOf("/* --- The dock, ported from the phone app"),
    css.indexOf("/* --- Opaque surface")
  ) + rule(".dashboard-topbar");
  assert.doesNotMatch(chrome, /backdrop-filter: blur/);
});
