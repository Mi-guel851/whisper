import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

/**
 * THE 2026-10 CROSS-PLATFORM PASS — dark by default, the auth word drift, and
 * Coins out of the navbar. This file guards the WEB half; the native half has
 * its own suite (`whisper-native/tests/dark-first-auth-drift-and-nav.test.mjs`),
 * and the parity of the two walls is asserted here by comparing their row
 * tables directly.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

/* ── 1. The "Welcome back" pill is dead on both platforms ─────────────── */

test("no welcome-back toast survives anywhere", () => {
  const webLogin = read("../app/login/page.tsx");
  const nativeLogin = read("../whisper-native/app/(auth)/login.tsx");
  assert.doesNotMatch(webLogin, /Welcome back! 👋/);
  assert.doesNotMatch(nativeLogin, /Welcome back! 👋/);
  /* The forced-password notice is NOT the pill — it stays. */
  assert.match(webLogin, /Set a new password to continue\./);
});

/* ── 2. Dark by default; a chosen theme belongs to the device ─────────── */

test("the base CSS and metadata paint dark before anything else", () => {
  const css = read("../app/globals.css");
  const layout = read("../app/layout.tsx");
  assert.match(css, /:root,\n\[data-surface="dark"\] \{\n  color-scheme: dark;\n\n  --theme-bg:             #000000;/);
  assert.match(layout, /themeColor: "#000000"/);
  /* The pre-paint script paints the stored preference whatever the session
     state is — and it no longer scans every localStorage entry looking for a
     token to decide, which is both the gate and the cost. */
  /* Two dark themes only: legacy light/system migrate to dark pre-paint. */
  assert.match(layout, /var pref = stored === "mono" \? "mono" : "dark";/);
  assert.match(layout, /document\.documentElement\.style\.colorScheme = "dark";/);
  assert.doesNotMatch(layout, /dataset\.theme = "light"/);
  assert.doesNotMatch(layout, /indexOf\("-auth-token"\)/);
  assert.doesNotMatch(layout, /var signedIn = false;/);
});

test("the provider keeps the device theme and replicates it to the account", () => {
  const provider = read("../components/ThemeProvider.tsx");
  assert.match(provider, /useState<ThemeId>\("dark"\)/);
  assert.match(provider, /let selected: ThemeId = deviceTheme \?\? "dark";/);
  /* The two rules that made a chosen theme die on reload or sign-out. */
  assert.doesNotMatch(provider, /Signed out: always dark/);
  assert.doesNotMatch(provider, /selected = "dark";/);
  assert.match(provider, /onAuthStateChange/);
  assert.match(provider, /event === "SIGNED_IN"/);
  assert.match(provider, /event === "SIGNED_OUT"/);
  /* Signing out re-applies the device pick; it does not reset it. */
  assert.match(provider, /if \(event === "SIGNED_OUT"\) \{[\s\S]{0,900}readStoredThemeOrNull\(\)/);
  /* Account sync stays — as a replica. The device writes across a disagreeing
     row rather than being overwritten by it, because `theme_preference` is
     `not null default 'dark'` (202608050001) for every row never updated. */
  assert.match(provider, /theme_preference: id/);
  assert.match(provider, /theme_preference: deviceTheme/);
  assert.match(provider, /const chosen = deviceTheme \?\? accountTheme;/);
});

test("the appearance picker is a device surface, open while signed out", () => {
  const appearance = read("../app/appearance/page.tsx");
  assert.match(appearance, /const \[signedIn, setSignedIn\] = useState<boolean \| null>\(null\);/);
  assert.match(appearance, /Your theme lives on this device, so it stays put signed out\./);
  /* The gate that hid the picker from a signed-out visitor is gone. */
  assert.doesNotMatch(appearance, /signedIn === false \? "hidden"/);
  assert.match(appearance, /<div className="space-y-3">/);
});

/* ── 3. The word wall: present, GPU-only, reduced-motion aware, at parity ── */

test("the word wall's drift is compositor-only and stays off the auth screens", () => {
  const css = read("../app/globals.css");
  const wall = read("../components/auth/AuthWordWall.tsx");
  const shell = read("../components/auth/AuthShell.tsx");
  /* The wall is the public profile page's backdrop. On the auth screens it made
     the sign-in form read as a poster behind moving type, so the shell no
     longer renders it — the CSS below still drives the public page's wall. */
  assert.doesNotMatch(shell, /AuthWordWall/);
  assert.match(css, /\.auth-words-track \{[\s\S]*will-change: transform;[\s\S]*animation-timing-function: linear;/);
  assert.match(css, /@keyframes auth-words-leftward \{\s*from \{ transform: translateX\(0\); \}\s*to   \{ transform: translateX\(-50%\); \}\s*\}/);
  assert.match(css, /@keyframes auth-words-rightward \{\s*from \{ transform: translateX\(-50%\); \}\s*to   \{ transform: translateX\(0\); \}\s*\}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.auth-words-track \{ animation-play-state: paused; \}\s*\}/);
  /* No JS per frame: the component renders static markup and one shared word
     source — no timers, no rAF, no state. */
  assert.doesNotMatch(wall, /useState|setInterval|requestAnimationFrame/);
  assert.match(wall, /whisperLane/);
});

test("the two platforms' walls are the same five rows", () => {
  const web = read("../components/auth/AuthWordWall.tsx");
  const native = read("../whisper-native/components/WordWall.tsx");
  for (const [webDur, nativeDur] of [
    ["duration: 46", "durationMs: 46_000"],
    ["duration: 60", "durationMs: 60_000"],
    ["duration: 34", "durationMs: 34_000"],
    ["duration: 52", "durationMs: 52_000"],
    ["duration: 40", "durationMs: 40_000"],
  ]) {
    assert.ok(web.includes(webDur), `the web wall loops in ${webDur}s`);
    assert.ok(native.includes(nativeDur), `the native wall loops in ${nativeDur}ms`);
  }
  for (const top of ['"5%"', '"23%"', '"40%"', '"57%"', '"75%"']) {
    assert.ok(web.includes(`top: ${top}`), `the web wall parks a row at ${top}`);
    assert.ok(native.includes(`top: ${top}`), `the native wall parks a row at ${top}`);
  }
  /* The native wall animates on the UI thread and honours reduced motion. */
  assert.match(native, /withRepeat\(/);
  assert.match(native, /Easing\.linear/);
  assert.match(native, /if \(reducedMotion\) return undefined;/);
});

/* ── 4. Coins: out of both navbars, into the profile, and still reachable ── */

test("coins left the mobile nav and the grid re-spaced", () => {
  const nav = read("../components/BottomNavigation.tsx");
  assert.doesNotMatch(nav, /href: "\/premium"/);
  assert.doesNotMatch(nav, /label: "Coins"/);
  assert.match(nav, /grid w-full(?: max-w-3xl)? grid-cols-5 items-stretch/);
  /* The other five destinations keep their order and badges. */
  for (const href of ["/dashboard", "/discover", "/inbox", "/notifications", "/profile"]) {
    assert.ok(nav.includes(`href: "${href}"`), `${href} remains in the nav`);
  }
});

test("coins left the desktop tab strip and open from the profile strip", () => {
  const app = read("../components/webapp/WhisperWebApp.tsx");
  assert.doesNotMatch(app, /label: "Coins"/);
  assert.match(app, /activeTab === "coins"/);
  assert.match(app, /switchTab\("coins"\)/);
});

test("the web profile header carries the coin chip and the route stays alive", () => {
  const profile = read("../app/profile/page.tsx");
  const chip = read("../components/profile/WalletChip.tsx");
  assert.match(profile, /<WalletChip userId=\{profile\.id\} \/>/);
  assert.match(chip, /\.from\("coins"\)\s*\.select\("balance"\)/);
  assert.match(chip, /href="\/coins"/);
  assert.match(chip, /tabular-nums/);
  assert.match(chip, /if \(balance === null\) return null;/);
});
