import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const legal = read("../app/legal.tsx");
const legalContent = read("../lib/legal.ts");
const theme = read("../lib/theme.ts");
const activity = read("../app/(tabs)/notifications.tsx");
const friends = read("../app/friends.tsx");
const blur = read("../lib/blur.ts");

/*
 * These are source-level guardrails for theme and blur regressions. They do
 * not replace the required light/dark device pass; no real device was used by
 * this test suite.
 */

test("Terms, Privacy, and Community Guidelines share theme-aware legal ink", () => {
  assert.match(legal, /<Text style=\{styles\.sectionTitle\}>\{section\.title\}<\/Text>/);
  assert.match(legal, /<Text style=\{styles\.sectionBody\}>\{section\.body\}<\/Text>/);
  assert.match(legal, /sectionTitle: \{[^}]*color: COLORS\.text/);
  assert.match(legal, /sectionBody: \{[\s\S]*?color: COLORS\.muted/);
  assert.doesNotMatch(legal, /termsSectionTitle|termsSectionBody|page\.slug === "terms"/);
  for (const slug of ["terms", "privacy", "guidelines"]) {
    assert.ok(legalContent.includes(`slug: "${slug}"`), `the shared legal renderer includes ${slug}`);
  }
});

test("the legal ink tokens provide dark and light contrast", () => {
  assert.match(theme, /export const DARK: Palette[\s\S]*?text: "#FFFFFF"/);
  assert.match(theme, /export const LIGHT: Palette[\s\S]*?text: "#16172C"/);
  assert.match(theme, /export const LIGHT: Palette[\s\S]*?muted: "#767D9D"/);
  assert.match(theme, /export function applyPalette\(palette: Palette\): void \{\s*COLORS = palette\.colors;/);
});

test("Activity and the navigation chrome share the live frosted-glass policy", () => {
  /* SDK 55 introduced the valid Android BlurTargetView; SDK 57 keeps it. The tab dock targets
     the active scene while other surfaces use the isolated ambient backdrop.
     Real Dimezis blur remains enabled, with downsampling for scroll surfaces. */
  assert.match(blur, /export const BLUR_METHOD: BlurMethod = "dimezisBlurView"/);
  assert.match(blur, /export const BLUR_REDUCTION = 4/);
  assert.match(blur, /export const BLUR_REDUCTION_LIST = 8/);
  assert.match(activity, /scheduleUiWork/);
  assert.match(activity, /writeCacheDeferred/);
  assert.doesNotMatch(activity, /BlurView|blurReductionFactor/);
  /* Neither screen mounts a private BlurView any more; the chrome is the one
     place that owns live blur, and it reads the shared policy constants. */
  assert.doesNotMatch(friends, /BlurView|blurReductionFactor/);
  const tabs = read("../app/(tabs)/_layout.tsx");
  assert.match(tabs, /<GlassSurface[\s\S]*?blurTarget=\{activeScreenTarget\}[\s\S]*?blurMethod=\{CHROME_BLUR_METHOD\}[\s\S]*?intensity=\{CHROME_BLUR_INTENSITY\}/);
});
