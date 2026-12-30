import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("web and native offer exactly two dark themes: Dark and Black & White ('mono')", () => {
  const webThemes = read("lib/themes.ts");
  const webAppearance = read("app/appearance/page.tsx");
  /* The picker's list moved into its own module on 2026-12-27; the screen
     reads it. Both are checked so the list cannot drift back into the screen. */
  const nativeChoices = read("whisper-native/lib/themeChoices.ts");
  const nativeAppearance = read("whisper-native/app/appearance.tsx");
  const nativeAccountOptions = read("whisper-native/screens/profile/AccountOptionsSheet.tsx");

  for (const id of ["dark", "mono"]) {
    assert.match(webThemes, new RegExp(`id:\\s*"${id}"`), `web themes includes ${id}`);
    assert.match(nativeChoices, new RegExp(`id:\\s*"${id}"`), `native appearance includes ${id}`);
  }
  /* The picker must read the shared list, and the two lists must agree on
     order, names and swatch bands — the drift this test exists to stop. */
  assert.match(nativeAppearance, /THEME_CHOICES\.map/);
  const webOrder = [...webThemes.matchAll(/^\s*(dark|mono): \{/gm)].map((m) => m[1]);
  const nativeOrder = [...nativeChoices.matchAll(/id: "(dark|mono)"/g)].map((m) => m[1]);
  assert.deepEqual(webOrder, ["dark", "mono"], "web picker exposes exactly dark + mono");
  assert.doesNotMatch(webThemes, /id:\s*"(light|system)"/, "no light/system theme on web");
  assert.doesNotMatch(nativeChoices, /id:\s*"(light|system)"/, "no light/system theme on native");
  assert.deepEqual(nativeOrder, webOrder, "the native picker keeps the web's order");
  const themes = {
    dark: { name: "Dark", swatch: ["#000000", "#111111", "#8B5CF6"] },
    mono: { name: "Black & White", swatch: ["#000000", "#16181C", "#FFFFFF"] },
  };
  /* Whitespace-insensitive: the two lists are formatted by different linters. */
  const strip = (value) => value.replace(/\s+/g, "");
  for (const [id, theme] of Object.entries(themes)) {
    const block = nativeChoices.slice(nativeChoices.indexOf(`id: "${id}"`));
    assert.ok(block.includes(`name: "${theme.name}"`), `native ${id} is named ${theme.name}`);
    assert.ok(
      strip(block).includes(strip(`swatch: ${JSON.stringify(theme.swatch)}`)),
      `native ${id} swatch is the web's`
    );
    assert.ok(
      strip(webThemes).includes(strip(`swatch: ${JSON.stringify(theme.swatch)}`)),
      `web ${id} swatch is unchanged`
    );
  }
  assert.match(webThemes, /name:\s*"Black & White"/);
  assert.match(nativeChoices, /name:\s*"Black & White"/);
  assert.match(nativeAccountOptions, /resolvedTheme === "mono"\s*\?\s*"Black & White"/);
  assert.match(webAppearance, /var\(--profile-brand-ink\)/);
});

test("pre-paint initialization and both ThemeProviders persist 'mono' with valid dark color-scheme", () => {
  const layout = read("app/layout.tsx");
  const webProvider = read("components/ThemeProvider.tsx");
  const nativeProvider = read("whisper-native/lib/ThemeProvider.tsx");

  /* Stored light/system migrate to dark before first paint, both platforms. */
  assert.match(layout, /var pref = stored === "mono" \? "mono" : "dark";/);
  assert.match(layout, /document\.documentElement\.style\.colorScheme = "dark";/);
  assert.match(webProvider, /root\.style\.colorScheme = "dark";/);
  assert.match(webProvider, /normalizeThemePreference/);
  assert.match(webProvider, /setThemeId\(resolvedTheme === "mono" \? "dark" : "mono"\)/);
  assert.doesNotMatch(webProvider, /matchMedia/, "device scheme never paints web");

  assert.match(nativeProvider, /export type ThemePreference = "dark" \| "mono";/);
  assert.match(nativeProvider, /export type ResolvedTheme = ThemePreference;/);
  assert.match(nativeProvider, /value === "light" \|\| value === "system"/, "legacy values normalize");
  assert.match(nativeProvider, /return resolved === "mono" \? MONO : DARK;/);
  assert.match(nativeProvider, /setThemeId\(resolvedTheme === "mono" \? "dark" : "mono"\)/);
  assert.doesNotMatch(nativeProvider, /useColorScheme/, "device scheme never paints native");
});

test("OS light-mode media queries never override an explicit Black & White selection", () => {
  const css = read("app/globals.css");
  const coinsCss = read("app/premium/coins.css");

  const globalsLightFallbacks = css.match(/:root:not\(\[data-theme="dark"\][^)]*\)[^\n{]*/g) ?? [];
  assert.ok(globalsLightFallbacks.length >= 2, "expected globals.css prefers-color-scheme guards");
  for (const selector of globalsLightFallbacks) {
    assert.match(selector, /:not\(\[data-theme="mono"\]\)/, `${selector} must exclude mono`);
  }
  assert.match(
    coinsCss,
    /:root:not\(\[data-theme="dark"\]\):not\(\[data-theme="mono"\]\):not\(\[data-theme="light"\]\) \.coins-page/
  );
});

test("X 'Lights Out' monochrome palette matches across Web CSS and Native tokens", () => {
  const css = read("app/globals.css");
  const coinsCss = read("app/premium/coins.css");
  const nativeTheme = read("whisper-native/lib/theme.ts");
  const drawerTokens = read("whisper-native/components/feed/drawerTokens.ts");
  const walletTheme = read("whisper-native/lib/walletTheme.ts");

  const monoRoot = css.slice(css.indexOf(':root[data-theme="mono"] {'));
  assert.ok(monoRoot.length > 0, "mono CSS token block exists");
  assert.match(monoRoot, /--theme-bg:\s*#000000;/);
  assert.match(monoRoot, /--theme-card:\s*#16181c;/);
  assert.match(monoRoot, /--theme-border:\s*#2f3336;/);
  assert.match(monoRoot, /--theme-text:\s*#e7e9ea;/);
  assert.match(monoRoot, /--theme-text-muted:\s*#8b949e;/);
  assert.match(monoRoot, /--theme-accent-contrast:\s*#0f1419;/);
  assert.match(monoRoot, /--theme-blob-1:\s*none;/);
  assert.match(monoRoot, /--theme-blob-2:\s*none;/);
  assert.match(monoRoot, /--theme-blob-3:\s*none;/);
  assert.match(monoRoot, /:root\[data-theme="mono"\] \.premium-button-primary[\s\S]*?color:\s*#0f1419;/);
  assert.match(coinsCss, /:root\[data-theme="mono"\] \.coins-page[\s\S]*?--wallet-bg:\s*#000000;/);
  assert.match(coinsCss, /:root\[data-theme="mono"\] \.coins-page[\s\S]*?--wallet-on-hero:\s*#0f1419;/);

  const monoPalette = nativeTheme.slice(
    nativeTheme.indexOf("export const MONO: Palette = {"),
    nativeTheme.indexOf("export let PALETTE_ID")
  );
  assert.ok(monoPalette.length > 0, "native MONO palette exists");
  assert.match(monoPalette, /background:\s*"#000000"/);
  assert.match(monoPalette, /card:\s*"#16181C"/);
  assert.match(monoPalette, /border:\s*"#2F3336"/);
  assert.match(monoPalette, /text:\s*"#E7E9EA"/);
  assert.match(monoPalette, /muted:\s*"#8B949E"/);
  assert.match(monoPalette, /contrast:\s*"#0F1419"/);
  assert.match(monoPalette, /brandInk:\s*"#0F1419"/);
  assert.match(monoPalette, /alpha:\s*0/);
  assert.match(nativeTheme, /tint:\s*palette\.id === "light" \? "light" : "dark"/);
  assert.match(nativeTheme, /FILLS = palette\.id !== "light"/);

  assert.match(drawerTokens, /const MONO_TOKENS: DrawerTokens = \{[\s\S]*?surface:\s*"#000000"/);
  assert.match(drawerTokens, /if \(PALETTE_ID === "mono"\) return MONO_TOKENS;/);
  assert.match(walletTheme, /if \(PALETTE_ID === "mono"\) return "#000000";/);
});

test("all primary controls, tabs, switches, and coin pills maintain contrast in Black & White on Web and Native", () => {
  const css = read("app/globals.css");
  const segmentedTabs = read("components/SegmentedTabs.tsx");
  const discoverPage = read("app/discover/page.tsx");
  const notificationsPage = read("app/notifications/page.tsx");
  const publicProfile = read("app/u/[username]/ClientPage.tsx");
  const aiAssistant = read("components/ai/WhispersAiAssistant.tsx");

  assert.match(segmentedTabs, /color:\s*active\s*\?\s*"var\(--profile-brand-ink\)"/);
  assert.doesNotMatch(discoverPage, /className="on-dark[^"]*"[\s\S]{0,160}var\(--theme-accent-from\)/);
  assert.match(discoverPage, /color:\s*"var\(--profile-brand-ink\)"/);
  assert.match(notificationsPage, /color:\s*"var\(--profile-brand-ink\)"/);
  assert.match(publicProfile, /color:\s*"var\(--profile-brand-ink\)"/);
  assert.match(aiAssistant, /color:\s*"var\(--profile-brand-ink\)"/);
  assert.match(css, /:root\[data-theme="mono"\] \[role="switch"\]\[aria-checked="true"\] > span[\s\S]*?background-color:\s*#0f1419/);

  const nativeCoinPill = read("whisper-native/components/coins/CoinPill.tsx");
  const nativeToggle = read("whisper-native/components/Toggle.tsx");
  const nativeNotifications = read("whisper-native/app/(tabs)/notifications.tsx");
  const nativeCreateWhisper = read("whisper-native/app/create-whisper.tsx");
  const nativeHomeHero = read("whisper-native/components/home/HomeHero.tsx");

  assert.match(nativeCoinPill, /color=\{COLORS\.contrast\}/);
  assert.match(nativeToggle, /value \? COLORS\.contrast : "#FFFFFF"/);
  assert.match(nativeNotifications, /newBadgeText:\s*\{\s*color:\s*COLORS\.contrast/);
  assert.match(nativeNotifications, /replyText:\s*\{\s*color:\s*COLORS\.contrast/);
  assert.match(nativeCreateWhisper, /postText:\s*\{\s*color:\s*COLORS\.contrast/);
  assert.match(nativeHomeHero, /mono:\s*\["#16181C",\s*"#16181C"\]/);
});

test("glows are retired across all themes on both Web and Native, including avatar rings and verified badges", () => {
  const css = read("app/globals.css");
  const coinsCss = read("app/premium/coins.css");
  const webBg = read("components/Background.tsx");
  const nativeTheme = read("whisper-native/lib/theme.ts");
  const nativeBg = read("whisper-native/components/Background.tsx");
  const nativeEdgeGlow = read("whisper-native/components/ui/EdgeGlow.tsx");
  const nativeCoinPill = read("whisper-native/components/coins/CoinPill.tsx");

  assert.doesNotMatch(css, /\.verified-seal \{[^}]*drop-shadow/);
  assert.doesNotMatch(css, /\.official-seal \{[^}]*drop-shadow/);
  assert.match(css, /\.profile-avatar-ring \{[^}]*box-shadow:\s*none;/);
  assert.match(css, /\.own-profile-page \.own-profile-avatar::before \{\s*display:\s*none;/);
  assert.match(css, /\.coin-pill::before \{\s*display:\s*none;/);
  assert.match(css, /--membership-gold-glow:transparent;/);
  assert.match(coinsCss, /--wallet-glow:\s*transparent;/);
  assert.match(webBg, /const BLOB_ALPHA = 0;/);

  const darkPalette = nativeTheme.slice(
    nativeTheme.indexOf("export const DARK: Palette = {"),
    nativeTheme.indexOf("export const LIGHT: Palette = {")
  );
  const lightPalette = nativeTheme.slice(
    nativeTheme.indexOf("export const LIGHT: Palette = {"),
    nativeTheme.indexOf("export const MONO: Palette = {")
  );
  assert.match(darkPalette, /alpha:\s*0/);
  assert.match(lightPalette, /alpha:\s*0/);
  assert.doesNotMatch(nativeTheme, /edgeGlow:\s*"rgba\(/);
  assert.match(nativeBg, /const washOpacity = 0;/);
  assert.doesNotMatch(nativeEdgeGlow, /Animated\.loop/);
  assert.match(nativeCoinPill, /export function CoinGlow[\s\S]*?return null;/);
});

