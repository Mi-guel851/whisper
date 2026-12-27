/**
 * THE APPEARANCE PICKER — web parity, one press target per row, device-local.
 *
 * The screen was reskinned on 2026-12-27 to match the website's picker: same
 * four themes, same order, same swatches, the active one in the brand gradient
 * ring, and a footnote that says who the pick belongs to. The parity of the
 * LIST lives in tests/mono-theme-parity.test.mjs (it reads both clients); this
 * file pins the screen's own behaviour — that it reads that list, renders every
 * row as a radio with the right selected state, never remaps an id it hands to
 * `setThemeId`, and never gates a choice behind a session read.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const screen = read("../app/appearance.tsx");
const choices = read("../lib/themeChoices.ts");

test("the screen renders the shared list, in order, and nothing of its own", () => {
  assert.match(screen, /import \{ THEME_CHOICES, type ThemeChoiceId \} from "@\/lib\/themeChoices";/);
  assert.match(screen, /\{THEME_CHOICES\.map\(\(choice, index\) => \{/);
  /* One list, one place: no second inline array of ids or names. */
  assert.doesNotMatch(screen, /id: "(system|light|dark|mono)"/);
  assert.doesNotMatch(screen, /name: "(System|Light|Dark|Black & White)"/);
  assert.match(choices, /export const THEME_CHOICES: readonly ThemeChoice\[\] = \[/);
});

test("each row is a radio: one press target, selected state, id straight to setThemeId", () => {
  assert.match(screen, /accessibilityRole="radio"/);
  assert.match(screen, /accessibilityState=\{\{ selected: active \}\}/);
  assert.match(screen, /onPress=\{\(\) => choose\(choice\.id\)\}/);
  /* The id is the preference — handed over unchanged, never looked up by name. */
  assert.match(screen, /const choose = useCallback\(\s*\(id: ThemeChoiceId\) => \{/);
  assert.match(screen, /setThemeId\(id\)/);
  assert.doesNotMatch(screen, /setThemeId\((?!id\))/, "setThemeId never receives a remapped value");
  /* Haptics on a real change only: tapping the theme you already have is not
     rewarded with a buzz. */
  assert.match(screen, /if \(id === themeId\) return;\s*vibrate\("tap"\);/);
});

test("the active row is the gradient ring and the gradient check; the rest keep a hollow ring", () => {
  assert.match(screen, /<LinearGradient\s+colors=\{GRADIENT_COLORS\}[\s\S]{0,220}?StyleSheet\.absoluteFill/);
  assert.match(screen, /active \? \([\s\S]{0,900}?<LinearGradient[\s\S]{0,400}?name="checkmark"/);
  assert.match(screen, /\) : \(\s*<View style=\{styles\.checkIdle\} \/>\s*\)/);
  /* The three-band swatch is the web's 48dp plate: three vertical thirds. */
  assert.match(screen, /choice\.swatch\.map\(\(color, band\) => \(/);
  assert.match(screen, /swatch: \{[\s\S]{0,200}?flexDirection: "row"/);
  assert.match(screen, /swatchBand: \{ flex: 1, height: "100%" \}/);
});

test("the footnote explains where the pick lives, and the picker is never gated", () => {
  assert.match(screen, /const \{ userId \} = useSession\(\)/);
  assert.match(screen, /On this phone, signed in or out/);
  assert.match(screen, /On this phone and your account/);
  assert.match(screen, /Your theme stays put while you are signed out/);
  assert.match(screen, /copied to your account/);
  /* Nothing on the screen waits on a network read: no fetch, no await, no
     "loading" branch in front of the rows. */
  assert.doesNotMatch(screen, /fetch\(|await |isLoading|disabled=/);
});
