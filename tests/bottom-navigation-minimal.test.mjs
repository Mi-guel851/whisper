/**
 * The web dock is the phone dock.
 *
 * `components/BottomNavigation.tsx` renders `whisper-native/app/(tabs)/_layout.tsx`'s
 * GlassTabBar: an opaque, full-bleed surface with a hairline top edge, five
 * equal segments of a 22px glyph over a 9px/700 label, the focused glyph filled
 * with the brand ramp, the focused label in the dock accent, a 16 × 2.5 ramp
 * indicator beneath it, the Whispers tab resting on the ghost mark with its
 * persistent dot, and a solid pink count chip on the counted tabs.
 *
 * What this replaces: a floating, translucent, rounded dock with a violet
 * "pill" behind the focused segment and a set of shaded 3D glyphs. It looked
 * like a different product from the app, and on a phone the page scrolled
 * visibly past its rounded ends.
 *
 * The routes, the badge store, the presence dot and the safe-area handling were
 * not up for negotiation — those assertions are carried over unchanged.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const css = read("../app/globals.css");
const nav = read("../components/BottomNavigation.tsx");
const glyph = read("../components/navigation/NativeTabGlyph.tsx");

const dock = css.slice(
  css.indexOf("/* --- The dock, ported from the phone app"),
  css.indexOf("/* --- Opaque surface")
);
const rule = (selector) => {
  const start = dock.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `Missing ${selector}`);
  return dock.slice(start, dock.indexOf("}", start) + 1);
};

test("the five destinations and their symbols are unchanged", () => {
  const items = nav.slice(nav.indexOf("const ITEMS:"), nav.indexOf("export default"));
  assert.deepEqual([...items.matchAll(/href: "([^"]+)"/g)].map((m) => m[1]),
    ["/dashboard", "/discover", "/inbox", "/notifications", "/profile"]);
  assert.deepEqual([...items.matchAll(/icon: "([^"]+)"/g)].map((m) => m[1]),
    ["home", "discover", "inbox", "whispers", "profile"]);
});

test("the bar is the native surface: full-bleed, opaque, hairline top edge", () => {
  const bar = rule(".app-tabbar");
  assert.match(bar, /--nav-surface: #111114;/);
  assert.match(bar, /background: var\(--nav-surface\);/);
  assert.match(bar, /border-top: 1px solid var\(--nav-border\);/);
  assert.match(bar, /backdrop-filter: none;/);
  assert.match(rule(':root[data-theme="light"] .app-tabbar'), /--nav-surface: #ffffff;/);
  /* No floating dock: no radius, no side margins, no max width of its own. */
  assert.doesNotMatch(bar, /border-radius/);
  assert.doesNotMatch(dock, /min\(100%, 42rem\)/);
  assert.doesNotMatch(dock, /border-radius: 1\.[0-9]+rem/);
  assert.doesNotMatch(dock, /backdrop-filter: blur/);
});

test("glyph over label, 22px over 9px/700, and no pill behind the segment", () => {
  assert.match(rule(".app-tabbar-item"), /min-height: 64px;/);
  assert.match(rule(".app-tabbar-icon"), /width: 22px;/);
  assert.match(rule(".app-tabbar-label"), /font-size: 9px;/);
  assert.match(rule(".app-tabbar-label"), /font-weight: 700;/);
  /* The old dock painted a filled, bordered chip behind the active tab. */
  assert.equal(dock.includes(".app-tabbar-item.is-active {"), false);
  assert.doesNotMatch(rule(".app-tabbar-label"), /font-size: 0\.6875rem/);
});

test("selection is the native accent: ramp-filled glyph, accent label, ramp indicator", () => {
  assert.match(rule(".app-tabbar"), /--nav-accent: #8b5cf6;/);
  assert.match(rule(':root[data-theme="light"] .app-tabbar'), /--nav-accent: #2563eb;/);
  assert.match(rule(".app-tabbar-item.is-active .app-tabbar-label"), /color: var\(--nav-accent\);/);
  assert.match(rule(".app-tabbar-label"), /color: var\(--nav-muted\);/);
  assert.match(rule(".app-tabbar-pill"), /width: 16px;/);
  assert.match(rule(".app-tabbar-pill"), /height: 2\.5px;/);
  assert.match(rule(".app-tabbar-pill"), /background: var\(--brand-gradient\);/);
  assert.match(rule(".app-tabbar-item.is-active .app-tabbar-pill"), /opacity: 1;/);
  assert.match(glyph, /native-tab-ramp-/, "the focused glyph is ramp-filled");
  for (const stop of ["--brand-cyan", "--brand-blue", "--brand-purple"]) {
    assert.ok(glyph.includes(`var(${stop})`), `the glyph ramp carries ${stop}`);
  }
});

test("Whispers rests on the ghost, counts ride the pink chip, the dot stays lit", () => {
  assert.match(glyph, /name === "whispers" &&/, "Whispers has its own two states");
  assert.match(glyph, /fill="currentColor"/, "the idle ghost is the app's own mark");
  assert.match(glyph, /name === "whispers" &&\s*\(active \?/);
  assert.match(rule(".app-tabbar-dot"), /width: 6px;/);
  assert.match(rule(".app-tabbar-dot"), /background: #ef4444;/);
  assert.match(rule(".app-tabbar-count"), /height: 16px;/);
  assert.match(rule(".app-tabbar-count"), /background: #ec4899;/);
  assert.match(rule(".app-tabbar-count"), /font-weight: 900;/);
});

test("press feels like the device: whole-segment opacity, never a scale", () => {
  assert.match(rule(".app-tabbar-item"), /transition: opacity/);
  assert.match(rule(".app-tabbar-item:active"), /opacity: 0\.85;/);
  assert.doesNotMatch(nav, /active:scale-95/);
  assert.doesNotMatch(dock, /transform: scale\(0\.94\)/);
});

test("routes, unread counts, presence and the persistent dot are retained", () => {
  assert.match(nav, /pathname\.startsWith\(item\.href\)/);
  assert.match(nav, /pathname\.startsWith\("\/friends"\)/);
  assert.match(nav, /pathname\.startsWith\("\/active"\)/);
  assert.match(nav, /aria-current=\{active \? "page" : undefined\}/);
  assert.match(nav, /badge > 9 \? "9\+" : badge/);
  assert.match(nav, /item\.presenceDot && badges\.friendOnline/);
  assert.match(nav, /item\.dot && <span className="app-tabbar-dot"/);
  assert.match(nav, /grid-cols-5/);
  /* A focused tab is inert, like the native bar's `if (!route || focused) return`. */
  assert.match(nav, /if \(active\) event\.preventDefault\(\);/);
});

test("safe areas, narrow phones and reduced motion are handled", () => {
  for (const edge of ["bottom", "left", "right"]) {
    assert.ok(dock.includes(`env(safe-area-inset-${edge}, 0px)`));
  }
  assert.match(dock, /@media \(max-width: 23rem\)/);
  assert.match(dock, /@media \(min-width: 64rem\)/);
  assert.match(dock, /prefers-reduced-motion: reduce/);
});
