import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("SDK 57's reusable glass primitive gates native Liquid Glass and has safe fallbacks", () => {
  const pkg = JSON.parse(read("../package.json"));
  assert.equal(pkg.dependencies["expo-glass-effect"], "~57.0.4");

  const surface = read("../components/glass/GlassSurface.tsx");
  assert.match(surface, /isGlassEffectAPIAvailable\(\) && isLiquidGlassAvailable\(\)/);
  assert.match(surface, /AccessibilityInfo\.isReduceTransparencyEnabled\(\)/);
  assert.match(surface, /material = "tint"/);
  assert.match(surface, /<NativeGlassView/);
  assert.match(surface, /<BlurView/);
  assert.match(surface, /return \(\s*<View/);
  assert.match(surface, /export function GlassContainer/);
  assert.match(surface, /export function GlassPill/);
  assert.doesNotMatch(surface, /catch\s*\{\s*\}/);

  const tints = read("../components/glass/tokens.ts");
  assert.match(tints, /dark: "rgba\(/);
  assert.match(tints, /light: "rgba\(/);
});

test("medium cards and rows use expo-blur frost on Android, tint on iOS; strong cards stay liquid", () => {
  const card = read("../components/GlassCard.tsx");
  assert.match(card, /level === "strong" \? "liquid" : Platform\.OS === "android" \? "frost" : "tint"/);
  assert.match(card, /surfaceMaterial = material \?\? defaultMaterial/);
  assert.match(card, /edgeLight = false/);
  assert.doesNotMatch(card, /from "expo-blur"/);

  const row = card.slice(card.indexOf("export function GlassRow"), card.indexOf("export function GlassHeader"));
  assert.match(row, /material=\{Platform\.OS === "android" \? "frost" : "tint"\}/);
  assert.doesNotMatch(row, /material="liquid"|<BlurView/);
});

test("the dock is the platform's native bar, not a JS backdrop", () => {
  /* The dock used to be a `GlassSurface` over the active scene's blur target.
     It is now the OS control (UITabBarController / BottomNavigationView)
     reached through `NativeTabs`, so the "live chrome vs opaque fallback"
     decision moved into the tab policy — and there is no JS blur to mount. */
  const tabs = read("../app/(tabs)/_layout.tsx");
  const policy = read("../lib/nativeTabBar.ts");
  assert.match(tabs, /<NativeTabs/);
  assert.match(tabs, /import \{ NativeTabs \} from "expo-router\/unstable-native-tabs";/);
  assert.doesNotMatch(tabs, /GlassSurface|BlurView|blurTarget|CHROME_BLUR/);
  /* Translucency is a platform capability, and the opaque fallback is the
     theme's own surface. */
  assert.match(policy, /export function supportsTranslucentTabBar\(platform: string, version: number \| string\): boolean \{\s*if \(platform === "ios"\) return true;\s*return Number\(version\) >= 31;/);
  assert.match(policy, /blurEffect: translucent \? "systemChromeMaterial" : "none"/);
});

test("auth uses one panel material and avoids nested live blur in its fields", () => {
  const panel = read("../components/ui/GlassCard.tsx");
  assert.match(panel, /<GlassSurface\s+material="liquid"/);
  assert.match(panel, /<GlassSurface material="tint"/);

  const policy = read("../components/ui/AuthGlass.tsx");
  assert.match(policy, /controlBlurMethod = "none"/);

  const input = read("../components/ui/GlowInput.tsx");
  assert.match(input, /useAuthControlBlurMethod\(BLUR_METHOD\)/);
  assert.match(input, /blurMethod === "none"/);
});

test("secondary controls and connection status share the reusable tinted surface", () => {
  const button = read("../components/GradientButton.tsx");
  assert.match(button, /<GlassSurface material="tint" style=\{styles\.glass\}>/);
  assert.match(button, /<GlassSurface material="tint" style=\{\[styles\.iconSurface/);

  const networkChip = read("../components/NetworkChip.tsx");
  assert.match(networkChip, /<GlassPill/);
  assert.match(networkChip, /accessibilityLabel=\{label\}/);

  const exports = read("../components/glass/index.tsx");
  assert.match(exports, /GlassSurface, GlassContainer, GlassPill/);
});

test("Reduce Transparency also protects frost and tint on older iOS", () => {
  const surface = read("../components/glass/GlassSurface.tsx");
  assert.match(surface, /useReducedTransparency\(true\)/);
  assert.doesNotMatch(surface, /useReducedTransparency\(nativeGlassReady\)/);
  assert.match(surface, /if \(mounted && !eventReceived\) setReduced\(value\)/);
});
