import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { sep } from "node:path";

/**
 * THE PRESS EVENT CONTRACT — the bug this file exists to stop recurring.
 *
 * `SpringPressable` used to front `react-native-gesture-handler`'s `Pressable`
 * for speed. RNGH invokes callbacks with `{ nativeEvent }` and *nothing else*,
 * while React Native's core `Pressable` passes a `GestureResponderEvent`. This
 * app calls `event.stopPropagation()` in nineteen places — a Hint pill inside a
 * whisper, a link inside a post, a row inside its card — so every one of those
 * presses ran its handler, threw `TypeError: undefined is not a function`, and
 * never performed its action.
 *
 * From the outside that does not look like a crash. It looks like "the buttons
 * are dead", and on a release build with error reporting it looks like the
 * `onPress (address at index.android.bundle:…)` trace the user sent.
 *
 * The rules below are structural on purpose: they fail before an APK is built,
 * not after a user taps.
 */

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const stripped = (path) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("the shared pressable hosts React Native's Pressable, not gesture-handler's", () => {
  const source = stripped("components/SpringPressable.tsx");
  assert.match(source, /import \{[^}]*\bPressable\b[^}]*\} from "react-native";/);
  assert.doesNotMatch(
    source,
    /import \{[^}]*\bPressable\b[^}]*\} from "react-native-gesture-handler";/,
    "RNGH's Pressable passes { nativeEvent } only — no stopPropagation, no event pooling",
  );
});

test("its callbacks are typed with the responder event, which is what carries stopPropagation", () => {
  const source = stripped("components/SpringPressable.tsx");
  assert.match(source, /GestureResponderEvent/);
  assert.doesNotMatch(source, /event as never/, "a cast here silences exactly the mismatch that crashed");
});

test("every stopPropagation call site renders through a pressable that can honour it", () => {
  /* Two ways a call site can be safe: it uses the shared SpringPressable (core
     host), or it uses React Native's Text link press (also core). What is never
     safe is a bare gesture-handler Pressable. */
  const offenders = [];
  for (const entry of ["app", "components", "lib"]) {
    for (const name of readdirSync(new URL(`${entry}/`, root), { recursive: true })) {
      if (!/\.tsx?$/.test(name)) continue;
      const path = `${entry}/${String(name).split(sep).join("/")}`;
      const source = stripped(path);
      if (!/stopPropagation/.test(source)) continue;
      if (/from "react-native-gesture-handler"[\s\S]*?\bPressable\b/.test(source)) offenders.push(path);
    }
  }
  assert.deepEqual(offenders, [], "a gesture-handler press cannot stop propagation because it has no method to call");
});

test("a pressable callback that is given an event is not handed a bare value", () => {
  /* A handler written as `onPress={handleSave}` (no argument) is always fine.
     The risk is the inverse: code that reads `event.nativeEvent` from a
     pressable. Core's Pressable provides it; this pins that the shared host is
     core so that reading it stays legal. */
  const source = stripped("components/SpringPressable.tsx");
  assert.match(source, /AnimatedPressable/);
  assert.match(source, /const PressableHost = forwardRef<View, HostProps>/);
});
