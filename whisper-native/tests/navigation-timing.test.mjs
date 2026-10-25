import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const layout = read("../app/_layout.tsx");
const popupAnim = read("../lib/popupAnim.ts");

/* ------------------------------------------------------------------ */
/* Global transition timing                                            */
/*                                                                     */
/* Fades have no travel distance, so they can be near-instant (100ms). */
/* Slides cover real distance: below ~150ms a full-height slide reads  */
/* as a jump/flicker instead of motion, so modal slides sit at 160ms   */
/* and pushes at 200ms. Popup sheets are already at their floor.       */
/* ------------------------------------------------------------------ */

test("root switches fade in 100ms so handoffs feel instant", () => {
  for (const name of ["index", "(auth)", "(tabs)", "complete-profile", "call", "banned"]) {
    const re = new RegExp(
      `<Stack\\.Screen name="${name.replace(/[()]/g, "\\$&")}"[^>]*animation: "fade", animationDuration: 100`
    );
    assert.match(layout, re, `${name} should fade in 100ms`);
  }
  assert.doesNotMatch(layout, /animation: "fade", animationDuration: (?!100)\d+/);
});

test("bottom-sheet modals slide in 160ms — quick but still readable as motion", () => {
  for (const name of ["create-whisper", "settings", "coins", "whisper"]) {
    const re = new RegExp(
      `<Stack\\.Screen name="${name}"[^>]*animation: "slide_from_bottom", animationDuration: 160`
    );
    assert.match(layout, re, `${name} should slide up in 160ms`);
  }
  assert.doesNotMatch(layout, /animation: "slide_from_bottom", animationDuration: (?!160)\d+/);
});

test("pushed screens keep the 200ms slide and no stray durations creep in", () => {
  assert.match(layout, /animation: "slide_from_right",\s*animationDuration: 200,/);
  assert.match(
    layout,
    /<Stack\.Screen name="conversation" options=\{\{ animation: "slide_from_right", animationDuration: 200, freezeOnBlur: true \}\} \/>/
  );
  /* The only durations allowed app-wide are the three tuned steps. */
  const durations = [...layout.matchAll(/animationDuration: (\d+)/g)].map((m) => Number(m[1]));
  assert.ok(durations.length > 0);
  for (const d of durations) assert.ok([100, 160, 200].includes(d), `unexpected animationDuration: ${d}`);
});

test("popup sheets stay at their 110/90ms floor", () => {
  assert.match(popupAnim, /export const POPUP_OPEN_MS = 110;/);
  assert.match(popupAnim, /export const POPUP_CLOSE_MS = 90;/);
});
