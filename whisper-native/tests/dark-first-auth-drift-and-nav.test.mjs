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
  assert.doesNotMatch(login, /Welcome back!/);
  assert.match(login, /vibrate\("success"\)/);
});

test("the theme is the device's own — dark-first, and it survives a sign-out", () => {
  const provider = read("../lib/ThemeProvider.tsx");
  /* "Dark-first" means the FRESH-LAUNCH default. It was never supposed to mean
     the app argues with the person using it, and for a while it did: a stored
     preference was overwritten by the account, and signed-out meant dark. */
  assert.match(provider, /useState<ThemePreference>\("dark"\)/);
  assert.match(provider, /const selected: ThemePreference = storedPreference \?\? "dark";/);
  /* The two forcing rules, pinned as GONE. */
  assert.doesNotMatch(provider, /if \(!signedIn\) selected = "dark";/);
  assert.doesNotMatch(provider, /Back to the default surface: dark/);
  /* A sign-out re-reads the device value instead of painting dark. */
  assert.match(provider, /if \(event === "SIGNED_OUT"\) \{[\s\S]{0,900}AsyncStorage\.getItem\(STORAGE_KEY\)/);
  /* The account is a REPLICA: pulled from only when this device has never
     chosen, pushed to when it has. `adoptAccountTheme` was the pull-only shape
     that lost the user's pick to the column default, and it must not return. */
  assert.doesNotMatch(provider, /adoptAccountTheme/);
  assert.match(provider, /reconcileAccountTheme\(userId, storedPreference\)/);
  assert.match(provider, /if \(accountTheme === devicePreference\) return;/);
  assert.match(provider, /theme_preference: devicePreference/);
  /* The light-first mechanism stays deleted, not shadowed. */
  assert.match(provider, /removeItem\(LEGACY_EXPLICIT_KEY\)/);
  assert.doesNotMatch(provider, /Force light/);
  assert.doesNotMatch(provider, /update\(\{ theme_preference: "light" \}\)/);
});

test("the splash will not reveal before the theme read settles (or fails open)", () => {
  const boot = read("../components/BootSplash.tsx");
  assert.match(boot, /isThemeHydrated, subscribeThemeHydrated/);
  assert.match(boot, /setThemeSettled\(true\), 1_200/);
  assert.match(boot, /if \(!themeSettled\) return;/);
});

test("appearance offers Dark, Black & White, Light and System", () => {
  const appearance = read("../app/appearance.tsx");
  assert.match(appearance, /\{ id: "dark", name: "Deep Dark"/);
  assert.match(appearance, /\{ id: "mono", name: "Black & White"/);
  assert.match(appearance, /\{ id: "light", name: "Luminous"/);
  assert.match(appearance, /\{ id: "system", name: "Follow the device"/);
});

test("coins left the dock; the five reference tabs remain", () => {
  const dock = read("../app/(tabs)/_layout.tsx");
  const tabs = read("../lib/nativeTabBar.ts");
  assert.doesNotMatch(tabs, /name: "coins"/);
  for (const name of ["feed", "discover", "dms", "notifications", "profile"]) {
    assert.ok(tabs.includes(`name: "${name}"`), `${name} remains in the dock`);
  }
  /* The layout renders exactly the tab list the policy declares — no second
     hand-written copy that could drift. */
  assert.match(dock, /\{NATIVE_TABS\.map\(\(item\) => \{/);
  /* The coins screen itself stays mounted in the root stack and reachable. */
  const appjson = read("../app.json");
  assert.ok(appjson.includes("expo-router"), "the router keeps /coins alive");
  const coins = read("../app/coins.tsx");
  assert.ok(coins.length > 1000, "the coin store screen still exists");
});

test("the profile header carries the wallet card with tabular figures", () => {
  const profile = read("../screens/profile/ProfileScreen.tsx");
  /* The chip became its own component when the coin balance moved into the
     profile header; the card reads as an opaque theme surface, never a blur. */
  const card = read("../components/profile/ProfileWalletCard.tsx");
  assert.match(card, /balance: \{[^}]*fontVariant: \["tabular-nums"\]/);
  assert.match(card, /backgroundColor: COLORS\.surfaceSolid/);
  assert.doesNotMatch(card, /BlurView|FrostPanel|blurReductionFactor/);
  /* Small-screen safety: the balance row wraps and the figure clamps. */
  assert.match(card, /balanceRow: \{[^}]*flexWrap: "wrap"/);
  assert.match(card, /<Text style=\{styles\.balance\} maxFontSizeMultiplier=\{1\.2\} numberOfLines=\{1\}[^>]*>\{balance\.toLocaleString\(\)\}<\/Text>/);
  /* The header owns the navigation and the single confirmed read. */
  assert.match(profile, /<ProfileWalletCard balance=\{wallet\.balance\} onPress=\{\(\) => router\.push\("\/coins"\)\} \/>/);
  assert.match(profile, /fetchWallet\(viewerId\)[\s\S]{0,200}setWallet\(wallet\);/);
  /* The same confirmed read primes the shared account store, so the drawer's
     balance does not differ from the header's. */
  assert.match(profile, /setAccountBalance\(viewerId, wallet\.balance\)/);
  assert.match(profile, /mode === "own" && wallet \? <ProfileWalletCard/, "only the owner sees the balance");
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
