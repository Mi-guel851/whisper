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
  /* 2026-10-06 asked for real frost everywhere; the 2026-10-07 crash pass kept
     it on iOS and moved Android to fill+rim until SDK 54 (expo-blur 14.1.4's
     native view samples the activity root in its constructor — a fatal
     main-thread crash mid-transition, expo/expo#37904). The pins below guard
     the per-platform policy and the two downsampling tiers that keep list
     surfaces cheap while scrolling (see lib/blur.ts). */
  assert.match(blur, /export const BLUR_METHOD: BlurMethod = Platform\.OS === "android" \? "none" : "dimezisBlurView"/);
  assert.match(blur, /export const BLUR_REDUCTION = 4/);
  assert.match(blur, /export const BLUR_REDUCTION_LIST = 8/);
  assert.match(activity, /import \{ BLUR_METHOD, BLUR_REDUCTION_LIST \} from "@\/lib\/blur"/);
  assert.equal((activity.match(/blurReductionFactor=\{BLUR_REDUCTION_LIST\}/g) ?? []).length, 4);
  assert.match(friends, /import \{ BLUR_METHOD \} from "@\/lib\/blur"/);
  assert.match(friends, /experimentalBlurMethod=\{BLUR_METHOD\}/);
  const tabs = read("../app/(tabs)/_layout.tsx");
  assert.match(tabs, /<BlurView intensity=\{68\} tint=\{tint\} \{\.\.\.blurProps\(\)\}/);
});
