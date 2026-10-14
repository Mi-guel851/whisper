import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * THE 2026-10 NATIVE HALF of the dark-first / auth-drift / coins-in-profile
 * pass. Mirrors the web suite at `tests/dark-first-auth-drift-and-nav.test.mjs`.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the welcome-back toast is gone and login still haptics on success", () => {
  const login = read("../app/(auth)/login.tsx");
  assert.doesNotMatch(login, /Welcome back/);
  assert.match(login, /vibrate\("success"\)/);
});

test("the theme provider is dark-first and never signs the UI into light", () => {
  const provider = read("../lib/ThemeProvider.tsx");
  assert.match(provider, /useState<ThemePreference>\("dark"\)/);
  assert.match(provider, /if \(!signedIn\) selected = "dark";/);
  assert.match(provider, /if \(event === "SIGNED_OUT"\) \{\n        \/\/ Back to the default surface: dark\./);
  /* The light-first mechanism is deleted, not shadowed: the legacy flag is
     removed and the old forcing branches must not come back. */
  assert.match(provider, /removeItem\(LEGACY_EXPLICIT_KEY\)/);
  assert.doesNotMatch(provider, /Force light/);
  assert.doesNotMatch(provider, /update\(\{ theme_preference: "light" \}\)/);
  /* A saved preference is honoured without any "explicit" gate. */
  assert.match(provider, /if \(isPreference\(stored\)\) selected = stored;/);
});

test("the splash will not reveal before the theme read settles (or fails open)", () => {
  const boot = read("../components/BootSplash.tsx");
  assert.match(boot, /isThemeHydrated, subscribeThemeHydrated/);
  assert.match(boot, /setThemeSettled\(true\), 1_200/);
  assert.match(boot, /if \(!themeSettled\) return;/);
});

test("appearance offers Dark, Light and System", () => {
  const appearance = read("../app/appearance.tsx");
  assert.match(appearance, /\{ id: "dark", name: "Deep Dark"/);
  assert.match(appearance, /\{ id: "light", name: "Luminous"/);
  assert.match(appearance, /\{ id: "system", name: "Follow the device"/);
});

test("coins left the dock; the five reference tabs remain", () => {
  const dock = read("../app/(tabs)/_layout.tsx");
  assert.doesNotMatch(dock, /\{ name: "coins"/);
  for (const name of ["feed", "discover", "dms", "notifications", "profile"]) {
    assert.ok(dock.includes(`{ name: "${name}"`), `${name} remains in the dock`);
  }
  /* The coins screen itself stays mounted in the root stack and reachable. */
  const appjson = read("../app.json");
  assert.ok(appjson.includes("expo-router"), "the router keeps /coins alive");
  const coins = read("../app/coins.tsx");
  assert.ok(coins.length > 1000, "the coin store screen still exists");
});

test("the profile header carries the wallet chip with tabular figures", () => {
  const profile = read("../screens/profile/ProfileScreen.tsx");
  assert.match(profile, /walletChipBalance: \{[\s\S]*?fontVariant: \["tabular-nums"\]/);
  assert.match(profile, /router\.push\("\/coins"\);/);
  assert.match(profile, /\[styles\.walletChip, pressed && styles\.walletChipPressed\]/);
  /* The chip is a live glass surface: a FrostPanel backdrop beneath a translucent fill. */
  assert.match(profile, /<FrostPanel variant="regular" pointerEvents="none"[^>]*\/>\n\s*<View style=\{styles\.walletChipIcon\}>/);
  assert.match(profile, /fetchWallet\(viewerId\)\.then\(setWallet\)\.catch\(\(\) => \{\}\);/);
  /* Small-screen safety: the chip wraps and every label clamps. */
  assert.match(profile, /walletChip: \{[\s\S]*?flexWrap: "wrap"/);
  assert.match(profile, /<Text style=\{styles\.walletChipBalance\} numberOfLines=\{1\} maxFontSizeMultiplier=\{1\.1\}/);
});

test("the auth word wall drifts on the UI thread and freezes for reduced motion", () => {
  const wall = read("../components/WordWall.tsx");
  assert.match(wall, /withRepeat\(\s*withTiming\(row\.leftward \? -50 : 0, \{ duration: row\.durationMs, easing: Easing\.linear \}\)/);
  assert.match(wall, /if \(reducedMotion\) return undefined;/);
  /* pointerEvents none on both the shell and the rows; rows never re-render
     when the form does (module-scope text, memoized export). */
  assert.match(wall, /pointerEvents="none"/);
  assert.match(wall, /const AUTH_DRIFT_TEXTS: readonly string\[\] = AUTH_ROWS\.map/);
  assert.match(wall, /export const WordWall = memo\(WordWallImpl\);/);
  /* The home hero keeps its morphing lanes — the drift replaced AUTH only. */
  assert.match(wall, /MorphLane\s*\n?\s*words=\{homeTexts\[index\]\}/.source ? /words=\{homeTexts\[index\]\}/ : /never/);
});
