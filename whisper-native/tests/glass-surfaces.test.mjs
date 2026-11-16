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

test("the dock keeps live native chrome and an opaque theme surface where it cannot run", () => {
  const tabs = read("../app/(tabs)/_layout.tsx");
  assert.match(tabs, /const liveChrome = supportsLiveChrome\(Platform\.OS, Platform\.Version\) && Boolean\(activeScreenTarget\);/);
  assert.match(tabs, /liveChrome \? \(\s*<GlassSurface[\s\S]*?material="liquid"[\s\S]*?blurTarget=\{activeScreenTarget\}[\s\S]*?\) : null/);
  assert.match(tabs, /if \(!supportsLiveChrome\(Platform\.OS, Platform\.Version\)\) return content;/);
  assert.match(tabs, /const barBackground = liveChrome \? GLASS\.tabBar\.bg : COLORS\.surfaceSolid;/);
  assert.match(tabs, /intensity=\{CHROME_BLUR_INTENSITY\}/);
  assert.match(tabs, /paddingBottom: insets\.bottom/);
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
