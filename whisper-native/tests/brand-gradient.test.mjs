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

test("shared controls and both native icon systems use the shared ramp", async () => {
  const [button, authButton, brandIcon, lucide] = await Promise.all([
    source("components/GradientButton.tsx"),
    source("components/ui/AuthButton.tsx"),
    source("components/BrandIcon.tsx"),
    source("components/icons/Lucide.tsx"),
  ]);
  assert.match(button, /colors=\{GRADIENT_COLORS\}/);
  assert.match(authButton, /GRADIENT_COLORS/);
  assert.match(brandIcon, /isGradientIconColor/);
  assert.match(brandIcon, /<MaskedView/);
  assert.match(brandIcon, /colors=\{GRADIENT_COLORS\}/);
  assert.match(lucide, /isGradientIconColor/);
  assert.match(lucide, /BRAND_GRADIENT\[2\]/);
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

test("the coin purchase CTA also uses the shared brand ramp", async () => {
  const coins = await source("app/coins.tsx");
  assert.match(coins, /<LinearGradient colors=\{GRADIENT_COLORS\}[^>]*>/);
  assert.doesNotMatch(coins, /BUY_GRADIENT|POPULAR_GRADIENT/);
});
