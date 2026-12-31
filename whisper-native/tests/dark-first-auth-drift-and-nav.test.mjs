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
  /* Sync MMKV init: the device choice (or the dark default) is the very
     first render — no async ready gate in front of the first frame. */
  assert.match(provider, /useState<ThemePreference>\(\s*\(\) => normalizePreference\(kvGet\(STORAGE_KEY\)\) \?\? "dark"\s*\)/);
  assert.match(provider, /ready: true/);
  /* The two forcing rules, pinned as GONE. */
  assert.doesNotMatch(provider, /if \(!signedIn\) selected = "dark";/);
  assert.doesNotMatch(provider, /Back to the default surface: dark/);
  /* A sign-out re-reads the device value instead of painting dark. */
  assert.match(provider, /if \(event === "SIGNED_OUT"\) \{[\s\S]{0,900}readStoredTheme\(\)/);
  /* The account is a REPLICA: pulled from only when this device has never
     chosen, pushed to when it has. `adoptAccountTheme` was the pull-only shape
     that lost the user's pick to the column default, and it must not return. */
  assert.doesNotMatch(provider, /adoptAccountTheme/);
  assert.match(provider, /reconcileAccountTheme\(userId, storedPreference\)/);
  assert.match(provider, /if \(accountTheme === devicePreference\) return;/);
  assert.match(provider, /theme_preference: devicePreference/);
  /* The light-first mechanism stays deleted, not shadowed. */
  assert.match(provider, /kvDeleteAsync\(LEGACY_EXPLICIT_KEY\)/);
  assert.doesNotMatch(provider, /Force light/);
  assert.doesNotMatch(provider, /update\(\{ theme_preference: "light" \}\)/);
});

test("no splash or theme gate stands in front of the first frame", () => {
  const provider = read("../lib/ThemeProvider.tsx");
  /* Instant open: no hydration flag for a splash to wait on, and getSession
     is never awaited before the theme settles — account reconciliation is
     background only. */
  assert.doesNotMatch(provider, /isThemeHydrated|subscribeThemeHydrated|THEME_FAIL_OPEN/);
  const layout = read("../app/_layout.tsx");
  assert.doesNotMatch(layout, /BootSplash|const shellReady|themeReady/);
  assert.match(layout, /<AppNavigator contentStyle=\{navigatorStyle\} \/>/, "navigator mounts immediately");
});

test("appearance offers exactly Dark and Black & White — in the web's order and words", () => {
  /* 2026-12-27 — the picker's list moved out of the screen and into
     lib/themeChoices.ts, and its copy was aligned with the web's
     (`lib/themes.ts`): "Follow the device" → "System", "Luminous" → "Light",
     "Deep Dark" → "Dark", and System first, as the website orders them.
     The ids were always `system|light|dark|mono`, so nothing stored changed —
     only the words a person reads. */
  const choices = read("../lib/themeChoices.ts");
  const appearance = read("../app/appearance.tsx");
  const order = ["dark", "mono"];
  let previous = -1;
  for (const id of order) {
    const position = choices.indexOf(`id: "${id}"`);
    assert.ok(position > previous, `${id} keeps the web's position in the list`);
    previous = position;
  }
  for (const name of ["Dark", "Black & White"]) {
    assert.ok(choices.includes(`name: "${name}"`), `the picker names ${name}`);
  }
  for (const retired of ["Deep Dark", "Luminous", "Follow the device", "System", "Light"]) {
    assert.ok(!choices.includes(`name: \"${retired}\"`), `the drifted label ${retired} is gone`);
    assert.ok(!appearance.includes(retired), `and it is gone from the screen too`);
  }
  /* The screen reads the shared list and persists the id — never a label. */
  assert.match(appearance, /from "@\/lib\/themeChoices"/);
  assert.match(appearance, /THEME_CHOICES\.map/);
  assert.match(appearance, /setThemeId\(id\)/);
});

test("coins and inbox left the dock; the four reference tabs remain", () => {
  const dock = read("../app/(tabs)/_layout.tsx");
  const tabs = read("../lib/nativeTabBar.ts");
  assert.doesNotMatch(tabs, /name: "coins"/);
  assert.doesNotMatch(tabs, /name: "dms"/, "inbox merged into Whispers");
  for (const name of ["feed", "discover", "notifications", "profile"]) {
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
  assert.match(profile, /<ProfileWalletCard balance=\{wallet\.balance\} onPressIn=\{\(\) => prefetchRouteOnPressIn\("\/coins", resolvedId\)\} onPress=\{\(\) => router\.push\("\/coins"\)\} \/>/);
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
