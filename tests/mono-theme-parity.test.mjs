import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("web and native both keep System, Light, Dark and add Black & White ('mono')", () => {
  const webThemes = read("lib/themes.ts");
  const webAppearance = read("app/appearance/page.tsx");
  const nativeAppearance = read("whisper-native/app/appearance.tsx");
  const nativeAccountOptions = read("whisper-native/screens/profile/AccountOptionsSheet.tsx");

  for (const id of ["system", "light", "dark", "mono"]) {
    assert.match(webThemes, new RegExp(`id:\\s*"${id}"`), `web themes includes ${id}`);
    assert.match(nativeAppearance, new RegExp(`id:\\s*"${id}"`), `native appearance includes ${id}`);
  }
  assert.match(webThemes, /name:\s*"Black & White"/);
  assert.match(nativeAppearance, /name:\s*"Black & White"/);
  assert.match(nativeAccountOptions, /resolvedTheme === "mono"\s*\?\s*"Black & White"/);
  assert.match(webAppearance, /var\(--theme-accent-contrast\)/);
});

test("pre-paint initialization and both ThemeProviders persist 'mono' with valid dark color-scheme", () => {
  const layout = read("app/layout.tsx");
  const webProvider = read("components/ThemeProvider.tsx");
  const nativeProvider = read("whisper-native/lib/ThemeProvider.tsx");

  assert.match(
    layout,
    /var pref = stored === "light" \|\| stored === "dark" \|\| stored === "mono" \|\| stored === "system" \? stored : "dark";/
  );
  assert.match(
    layout,
    /document\.documentElement\.style\.colorScheme = resolved === "light" \? "light" : "dark";/
  );
  assert.match(webProvider, /root\.style\.colorScheme = resolved === "light" \? "light" : "dark";/);
  assert.match(webProvider, /setThemeId\(resolvedTheme === "light" \? "dark" : "light"\)/);

  assert.match(nativeProvider, /export type ThemePreference = "system" \| "light" \| "dark" \| "mono";/);
  assert.match(nativeProvider, /export type ResolvedTheme = "dark" \| "light" \| "mono";/);
  assert.match(nativeProvider, /value === "mono"/);
  assert.match(nativeProvider, /if \(resolved === "mono"\) return MONO;/);
  assert.match(nativeProvider, /setThemeId\(resolvedTheme === "light" \? "dark" : "light"\)/);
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
  assert.match(monoRoot, /--theme-text-muted:\s*#71767b;/);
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
  assert.match(monoPalette, /muted:\s*"#71767B"/);
  assert.match(monoPalette, /contrast:\s*"#0F1419"/);
  assert.match(monoPalette, /brandInk:\s*"#0F1419"/);
  assert.match(monoPalette, /alpha:\s*0/);
  assert.match(nativeTheme, /tint:\s*palette\.id === "light" \? "light" : "dark"/);
  assert.match(nativeTheme, /FILLS = palette\.id !== "light"/);

  assert.match(drawerTokens, /const MONO_TOKENS: DrawerTokens = \{[\s\S]*?surface:\s*"#000000"/);
  assert.match(drawerTokens, /if \(PALETTE_ID === "mono"\) return MONO_TOKENS;/);
  assert.match(walletTheme, /if \(PALETTE_ID === "mono"\) return "#000000";/);
});
