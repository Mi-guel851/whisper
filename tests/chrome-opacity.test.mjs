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

test("EVERY .dashboard-topbar rule stays opaque, not just the first one", () => {
  /* The reason this test exists: the bar was "fixed" once already and came
     back translucent, because `.dashboard-shell .dashboard-topbar` (0,2,0)
     is a SECOND, higher-specificity rule that re-applied `--dash-chrome` at
     88% with a blur. `rule()` above finds the first match and would never
     have caught it. Every rule that targets the bar is checked. */
  const blocks = [];
  const re = /([^{}]*\.dashboard-topbar[^{}]*)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(css))) blocks.push({ selector: match[1].trim(), body: match[2] });

  assert.ok(blocks.length >= 3, "expected the base, shell and state rules");

  for (const block of blocks) {
    const backgrounds = block.body.match(/background(?:-color)?\s*:[^;]+;/g) ?? [];
    for (const declaration of backgrounds) {
      assert.doesNotMatch(
        declaration,
        /transparent|rgba\(/,
        `${block.selector} paints a translucent bar: ${declaration.trim()}`
      );
    }
    assert.doesNotMatch(
      block.body,
      /backdrop-filter:\s*blur/,
      `${block.selector} samples the page behind the bar`
    );
  }

  /* The token itself is a solid surface in both palettes. */
  const chromeTokens = css.match(/--dash-chrome:[^;]+;/g) ?? [];
  assert.equal(chromeTokens.length, 3, "dark, light, and monochrome palettes");
  assert.equal(chromeTokens.filter((token) => /--dash-chrome: var\(--theme-surface-solid\);/.test(token)).length, 2,
    "dark and light palettes use the shared solid surface token");
  assert.ok(chromeTokens.includes("--dash-chrome: #000000;"),
    "the monochrome palette keeps its explicit opaque black chrome");
  /* `--theme-surface-solid` is opaque in both palettes — pinned so a future
     tint cannot turn the always-scrolled-under surface see-through. */
  assert.match(css, /--theme-surface-solid:\s*#17171e;/);
  assert.match(css, /--theme-surface-solid:\s*#ffffff;/);
});

test("the welcome hero is painted on an opaque body, not just a glow stack", () => {
  /* The card's gradient stack ends in translucent whites in the light theme
     (86% fading to 62%) and a 94% card in dark. Over the aurora that is a
     window: anything behind the hero reads through it. The gradients are the
     lighting; `background-color` is the body. */
  const hero = rule(".dashboard-shell .dashboard-welcome-card");
  assert.match(hero, /background-color: var\(--theme-card\);/);
  assert.match(hero, /background-image:/);
  /* A `background:` shorthand would reset the colour to transparent. */
  assert.doesNotMatch(hero, /[^-]background:/);
  /* `--theme-card` is the opaque card surface in both palettes. */
  assert.match(css, /--theme-card:\s*#111114;/);
  assert.match(css, /--theme-card:\s*#ffffff;/);
});

test("no chrome surface reintroduces a blur over scrolling content", () => {
  const chrome = css.slice(
    css.indexOf("/* --- The dock, ported from the phone app"),
    css.indexOf("/* --- Opaque surface")
  ) + rule(".dashboard-topbar");
  assert.doesNotMatch(chrome, /backdrop-filter: blur/);
});
