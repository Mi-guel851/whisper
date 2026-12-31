/**
 * THE APPEARANCE PICKER — the web page, ported exactly.
 *
 * 2026-12-31 device report: the native screen had drifted from the web —
 * a big title, per-theme blurbs, an always-on footnote, and a gradient
 * ring painted as an unclipped absolute-fill layer whose square corners
 * bled outside the rounded card. The screen now mirrors
 * app/appearance/page.tsx: same header, same uppercase eyebrow, same
 * cards (48dp swatch, name only, 2dp white/40 ring, 24dp gradient
 * check), signed-out note only while signed out, web copy verbatim.
 * The list parity lives in tests/mono-theme-parity.test.mjs.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const screen = read("../app/appearance.tsx");
const choices = read("../lib/themeChoices.ts");
const web = read("../../app/appearance/page.tsx");

test("the screen renders the shared list, in order, and nothing of its own", () => {
  assert.match(screen, /import \{ THEME_CHOICES, type ThemeChoiceId \} from "@\/lib\/themeChoices";/);
  assert.match(screen, /\{THEME_CHOICES\.map\(\(choice\) => \{/);
  assert.doesNotMatch(screen, /id: "(system|light|dark|mono)"/);
  assert.doesNotMatch(screen, /name: "(System|Light|Dark|Black & White)"/);
  assert.match(choices, /export const THEME_CHOICES: readonly ThemeChoice\[\] = \[/);
});

test("each row is a radio: one press target, selected state, id straight to setThemeId", () => {
  assert.match(screen, /accessibilityRole="radio"/);
  assert.match(screen, /accessibilityState=\{\{ selected: active \}\}/);
  assert.match(screen, /onPress=\{\(\) => choose\(choice\.id\)\}/);
  assert.match(screen, /const choose = useCallback\(\s*\(id: ThemeChoiceId\) => \{/);
  assert.match(screen, /setThemeId\(id\)/);
  assert.doesNotMatch(screen, /setThemeId\((?!id\))/, "setThemeId never receives a remapped value");
  assert.match(screen, /if \(id === themeId\) return;\s*vibrate\("tap"\);/);
});

test("web parity: eyebrow, name-only cards, white/40 ring, gradient check — no painted ring layer", () => {
  /* The web's exact structure and copy. */
  for (const copy of ["APPEARANCE", "Choose a theme",
    "Your theme lives on this device, so it stays put signed out."]) {
    assert.ok(web.includes(copy), `web has: ${copy}`);
    assert.ok(screen.includes(copy), `native has: ${copy}`);
  }
  assert.match(screen, /textTransform: "uppercase"/, "the eyebrow is the web's uppercase label");
  /* Active ring is a border (ring-2 ring-white/40), clipped by construction. */
  assert.match(screen, /rowActive: \{ borderColor: "rgba\(255,255,255,0\.4\)" \}/);
  assert.match(screen, /borderWidth: 2/);
  assert.match(screen, /borderRadius: 16/, "rounded-2xl");
  /* The defect: no absolute-fill gradient layer anywhere on the screen. */
  assert.doesNotMatch(screen, /StyleSheet\.absoluteFill/, "no unclipped gradient layer to bleed");
  assert.doesNotMatch(screen, /choice\.blurb/, "name only, like the web — no native blurbs");
  assert.doesNotMatch(screen, /checkIdle/, "no hollow ring the web does not draw");
  /* Gradient check, 24dp, 14pt tick — the web's h-6 w-6 / Check size 14. */
  assert.match(screen, /<LinearGradient[\s\S]{0,300}?name="checkmark" size=\{14\}/);
  assert.match(screen, /check: \{ width: 24, height: 24, borderRadius: 12/);
  /* 48dp three-band swatch, clipped. */
  assert.match(screen, /choice\.swatch\.map\(\(color, band\) => \(/);
  assert.match(screen, /swatch: \{[\s\S]{0,200}?width: 48,\s*height: 48,\s*borderRadius: 12,\s*overflow: "hidden"/);
});

test("the signed-out note is the web's, only while signed out, and the picker is never gated", () => {
  assert.match(screen, /const userId = useUserId\(\)/);
  assert.match(screen, /\{!signedIn \? \(/);
  assert.match(screen, /Sign in and Whisper copies the pick to your account, so a new device/);
  assert.doesNotMatch(screen, /fetch\(|await |isLoading|disabled=/);
});
