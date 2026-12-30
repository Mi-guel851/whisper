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

test("the legal ink tokens provide dark contrast in both dark themes", () => {
  assert.match(theme, /export const DARK: Palette[\s\S]*?text: "#FFFFFF"/);
  assert.doesNotMatch(theme, /export const LIGHT/, "two dark themes only");
  assert.match(theme, /export const MONO: Palette[\s\S]*?text: "#E7E9EA"/);
  assert.match(theme, /export function applyPalette\(palette: Palette\): void \{\s*COLORS = palette\.colors;/);
});

test("Activity and the navigation chrome share the live frosted-glass policy", () => {
  /* One policy, two consumers: the scrollable Activity screen and the dock.
   *
   * The scroll surfaces keep the shared live-blur tiers (chrome 4, list 8) —
   * now executed by the app's own `NativeBlurView` (RenderEffect on Android
   * 12+, a UIKit material on iOS). The dock has left this policy entirely: it
   * is the platform's tab bar, so its "frost" is the OS material and there is no
   * JS blur behind it. */
  assert.match(blur, /export const BLUR_METHOD: BlurMethod = "dimezisBlurView"/);
  assert.match(blur, /export const BLUR_REDUCTION = 4/);
  assert.match(blur, /export const BLUR_REDUCTION_LIST = 8/);
  assert.match(activity, /scheduleUiWork/);
  assert.match(activity, /writeCacheDeferred/);
  assert.doesNotMatch(activity, /BlurView|blurReductionFactor/);
  /* Neither screen mounts a private BlurView any more. */
  assert.doesNotMatch(friends, /BlurView|blurReductionFactor/);
  /* The dock is native chrome: a platform material, no sampled backdrop. */
  const tabs = read("../app/(tabs)/_layout.tsx");
  assert.match(tabs, /<NativeTabs/);
  assert.doesNotMatch(tabs, /GlassSurface|blurTarget|CHROME_BLUR_METHOD|CHROME_BLUR_INTENSITY/);
  assert.match(read("../lib/nativeTabBar.ts"), /blurEffect: translucent \? "systemChromeMaterial" : "none"/);
});
