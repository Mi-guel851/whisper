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

/**
 * INSTANT TAPS — the per-press measure is opt-in.
 *
 * Every press used to run a UI-thread `measure()` to publish `pressedOrigin`,
 * but only two consumers read it: `MorphSheet` (centre/page sheets and the
 * inbox long-press menu) and `CoinBurst`. A default press must not pay for an
 * origin nobody reads; the call sites that open those transitions opt in with
 * `recordOrigin`.
 */
test("pressedOrigin is measured only for recordOrigin opt-ins, never by default", () => {
  const source = stripped("components/SpringPressable.tsx");
  assert.match(source, /recordOrigin\?: boolean/, "the opt-in prop exists");
  assert.match(source, /recordOrigin = false/, "and defaults off");
  assert.match(
    source,
    /if \(recordOrigin && !disabled && !tab && \(onPress \|\| props\.onLongPress\)\) \{\s*runOnUI\(\(\) => \{ "worklet"; const rect = measure\(host\);/,
    "the measure() is gated on the opt-in",
  );
  assert.equal(
    (source.match(/measure\(host\)/g) ?? []).length,
    1,
    "exactly one measure site, so no second ungated path can creep back",
  );
});

test("the transitions that consume pressedOrigin opt in at their triggers", () => {
  // Inbox row -> long-press MorphSheet menu; AI launcher -> MorphSheet panel;
  // streak chip -> centre Sheet; coin tip send -> CoinBurst; wallet More ->
  // centre Sheet (via the rail's per-action flag).
  assert.match(stripped("screens/InboxScreen.tsx"), /recordOrigin\s*\n\s*onPressIn=\{premeasureMenuAnchor\}/);
  assert.match(stripped("components/WhispersAiLauncher.tsx"), /<Pressable\s*\n\s*recordOrigin/);
  assert.match(stripped("components/home/StreakChip.tsx"), /<Pressable\s*\n\s*recordOrigin/);
  assert.match(stripped("components/CoinTipSheet.tsx"), /recordOrigin\s*\n\s*onPress=\{\(\) => void send\(\)\}/);
  assert.match(stripped("app/coins.tsx"), /id: "more"[^}]*recordOrigin: true/);
  assert.match(stripped("components/coins/CoinActionRail.tsx"), /recordOrigin=\{action\.recordOrigin\}/);
  assert.match(stripped("components/GradientButton.tsx"), /recordOrigin=\{recordOrigin\}/);
});

test("no other file opts into recordOrigin without a named consumer", () => {
  /* If this fails, either a new MorphSheet/CoinBurst trigger was added (add it
     above with its consumer) or a press started paying for a measure nobody
     reads (remove the opt-in). */
  const allowed = new Set([
    "components/SpringPressable.tsx",
    "components/LeanPressable.tsx",
    "components/GradientButton.tsx",
    "components/CoinTipSheet.tsx",
    "components/WhispersAiLauncher.tsx",
    "components/home/StreakChip.tsx",
    "components/coins/CoinActionRail.tsx",
    "screens/InboxScreen.tsx",
    "app/coins.tsx",
  ]);
  const offenders = [];
  for (const entry of ["app", "components"]) {
    for (const name of readdirSync(new URL(`${entry}/`, root), { recursive: true })) {
      if (!/\.tsx?$/.test(name)) continue;
      const path = `${entry}/${String(name).split(sep).join("/")}`;
      if (allowed.has(path)) continue;
      if (/recordOrigin/.test(stripped(path))) offenders.push(path);
    }
  }
  assert.deepEqual(offenders, []);
});

test("inbox rows prewarm immediately on press-in, before navigation, deduped", () => {
  const source = stripped("screens/InboxScreen.tsx");
  const timer = source.indexOf("anchorMeasureTimerRef.current = setTimeout");
  const warm = source.indexOf("void prewarmConversation(myId, conversation.id)");
  const press = source.indexOf("onPress={() => onOpen(conversation)}", timer);
  assert.ok(timer >= 0 && warm >= 0 && warm < timer, "prewarm fires on press-in; only anchor measurement waits for the hold timer");
  assert.ok(press > warm, "and is armed before the onPress navigation handler");
  assert.match(source, /warmed\.id !== conversation\.id \|\| Date\.now\(\) - warmed\.at > 5000/, "repeat taps don't re-queue the read");
});

test("who-to-follow single-flight is a ref guard, not busy state", () => {
  const source = stripped("components/feed/WhoToFollowModule.tsx");
  assert.match(source, /followWrites\.current\.has\(person\.profile_id\)/);
  assert.match(source, /followWrites\.current\.add\(person\.profile_id\)/);
  assert.match(source, /followWrites\.current\.delete\(person\.profile_id\)/);
  assert.doesNotMatch(source, /if \(!userId \|\| busyId\) return/, "busy state neither stops a same-frame double-tap nor should block other people");
});
