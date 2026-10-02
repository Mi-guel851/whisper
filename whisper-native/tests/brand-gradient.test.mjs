import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = (relativePath) => readFile(path.join(root, relativePath), "utf8");

async function filesUnder(directory) {
  const entries = await readdir(path.join(root, directory), { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const relative = path.join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(relative) : [relative];
  }));
  return nested.flat();
}

test("the native brand ramp matches the welcome Start button everywhere", async () => {
  const theme = await source("lib/theme.ts");
  assert.match(theme, /BRAND_GRADIENT: BrandGradient = \["#22D3EE", "#3B82F6", "#A855F7"\]/);
  assert.match(theme, /GRADIENT_START = \{ x: 0, y: 0\.5 \}/);
  assert.match(theme, /GRADIENT_END = \{ x: 1, y: 0\.5 \}/);
  assert.match(theme, /gradientPrimary: BRAND_GRADIENT_LIGHT/);
  assert.match(theme, /BRAND_GRADIENT_LIGHT: BrandGradient = BRAND_GRADIENT/);
});

/**
 * THE 2026-09-28 POLICY: THE RAMP IS FOR CONTROLS, NOT FOR ICONOGRAPHY.
 *
 * This test used to assert the opposite — that `BrandIcon` masked every coloured
 * glyph with the brand ramp and that the SVG icon set did the same. That is what
 * made the whole app shimmer, and it is what the product owner asked to be
 * removed: gradient belongs on buttons, and on a nav item while it is actually
 * focused or pressed. Icons are flat.
 *
 * The assertions below are therefore two-sided on purpose: the ramp must still
 * exist on the controls that own it, and must NOT be applied automatically to an
 * icon or an SVG glyph.
 */
test("the ramp is reserved for controls, and icons stay flat", async () => {
  const [button, authButton, brandIcon, lucide, tabBar] = await Promise.all([
    source("components/GradientButton.tsx"),
    source("components/ui/AuthButton.tsx"),
    source("components/BrandIcon.tsx"),
    source("components/icons/Lucide.tsx"),
    source("app/(tabs)/_layout.tsx"),
  ]);

  // Controls still carry the brand ramp.
  assert.match(button, /colors=\{GRADIENT_COLORS\}/);
  assert.match(authButton, /GRADIENT_COLORS/);

  // Icons do not, unless a call site explicitly opts in for a glyph that sits
  // on a branded button.
  assert.match(brandIcon, /gradient = false/);
  assert.match(brandIcon, /if \(!gradient\)/);
  assert.doesNotMatch(brandIcon, /isGradientIconColor\(color\)/);

  // The one legitimate mask lives behind that opt-in.
  assert.match(brandIcon, /<MaskedView/);

  // SVG iconography asks the theme's classifier and paints flat, because the
  // classifier answers "no" for every colour.
  assert.match(lucide, /const branded = isGradientIconColor\(color\)/);

  // ...and the theme answers "no" to every colour, so `branded` is always false.
  const theme = await source("lib/theme.ts");
  assert.match(theme, /export function isGradientIconColor\(_color: unknown\): boolean \{\s*return false;\s*\}/);

  // A focused tab item is the one place a glyph may take the ramp.
  assert.match(tabBar, /colors=\{GRADIENT_COLORS\}/);
});

test("native screens cannot bypass the shared Ionicons treatment", async () => {
  const files = await filesUnder(".");
  const violations = [];
  for (const file of files.filter((name) => name.endsWith(".tsx") && name !== "components/BrandIcon.tsx")) {
    const text = await source(file);
    if (text.includes('from "@expo/vector-icons"')) violations.push(file);
  }
  assert.deepEqual(violations, [], "Import BrandIonicons instead of Ionicons directly");
});

test("the native coin wallet mirrors the web store gradient instead of the bright app-wide ramp", async () => {
  const coins = await source("app/coins.tsx");
  const webCoinsCss = await readFile(path.resolve(root, "../app/premium/coins.css"), "utf8");

  assert.match(webCoinsCss, /radial-gradient\(ellipse at 83% 24%, #6330a5 0%, transparent 48%\)/);
  assert.match(webCoinsCss, /radial-gradient\(ellipse at 12% 95%, #334d87 0%, transparent 38%\)/);
  assert.match(webCoinsCss, /linear-gradient\(130deg,#240c46,#29134e 65%,#0b203e\)/);
  assert.match(webCoinsCss, /linear-gradient\(110deg,#21c6df,#a14ff4\)/);
  assert.match(webCoinsCss, /linear-gradient\(90deg,#24c9df,#aa59ef\)/);
  assert.match(webCoinsCss, /linear-gradient\(90deg,#2ec5df,#a353ef\)/);

  assert.match(coins, /<WalletHeroBackground \/>/);
  assert.match(coins, /WALLET_ACTION_GRADIENT = \["#21c6df", "#a14ff4"\]/);
  assert.match(coins, /WALLET_RIM_GRADIENT = \["#24c9df", "#aa59ef"\]/);
  assert.match(coins, /WALLET_POPULAR_GRADIENT = \["#2ec5df", "#a353ef"\]/);
  assert.match(coins, /#240c46[\s\S]*#29134e[\s\S]*#0b203e/);
  assert.match(coins, /#6330a5[\s\S]*#334d87/);
  assert.match(coins, /page: \{ paddingHorizontal: 16, paddingTop: 16, width: "100%", maxWidth: 460/);
  assert.match(coins, /heroCard: \{[^}]*padding: 26/);
  assert.match(coins, /paddingVertical: 14, paddingHorizontal: 16/);
  assert.match(coins, /Premium Wallet[\s\S]*Current balance[\s\S]*Whisper Coins[\s\S]*Copy Address[\s\S]*Transfer[\s\S]*Wallet Address[\s\S]*Buy Coins[\s\S]*Via Paystack[\s\S]*Wallet History/);
  assert.doesNotMatch(coins, /GRADIENT_COLORS|BUY_GRADIENT/);
});
