import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadPureTs } from "./helpers/load-pure-ts.mjs";

/**
 * TIER 4's MISSING WIRE, PINNED.
 *
 * §6 of `docs/PERFORMANCE.md` could measure cold start, frames, memory and
 * battery from adb, but not screen time-to-interactive — that is a JS event.
 * `lib/screenTiming.ts` is that event now: a bounded ring fed by the same
 * first-frame mark the observability SDK already uses. These tests are about
 * the properties a diagnostic can get wrong in a way nobody notices until the
 * numbers lie: growth, eviction, malformed percentiles and dev builds.
 */

globalThis.__DEV__ = false;
const timing = await loadPureTs(fileURLToPath(new URL("../lib/screenTiming.ts", import.meta.url)));

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("a screen's first frame records one sample and publishes the table", () => {
  timing.resetScreenTimings();
  const screen = timing.screenFirstFrame("conversation");
  timing.recordScreenReady(screen);
  const rows = timing.screenTimings();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].route, "conversation");
  assert.equal(rows[0].samples, 1);
  assert.equal(typeof rows[0].medianMs, "number");
  assert.deepEqual(globalThis.__WHISPER_SCREEN_TIMINGS__, rows, "the device harness reads the same table");
});

test("reopening a route accumulates samples instead of replacing the history", () => {
  timing.resetScreenTimings();
  for (let index = 0; index < 3; index += 1) {
    timing.recordScreenReady(timing.screenFirstFrame("feed"));
  }
  const [row] = timing.screenTimings();
  assert.equal(row.samples, 3, "the median needs more than the last open");
  assert.ok(row.medianMs >= 0);
});

test("the ring is bounded, evicting the oldest route first", () => {
  timing.resetScreenTimings();
  for (let index = 0; index < 60; index += 1) {
    timing.recordScreenReady(timing.screenFirstFrame(`route-${index}`));
  }
  const rows = timing.screenTimings();
  assert.ok(rows.length <= 40, `ring grew to ${rows.length}`);
  assert.equal(rows.some((row) => row.route === "route-0"), false, "the oldest route was evicted");
  assert.equal(rows.at(-1).route, "route-59", "the newest route is kept");
});

test("samples per route are capped, so a long session cannot grow memory", () => {
  timing.resetScreenTimings();
  for (let index = 0; index < 50; index += 1) {
    timing.recordScreenReady(timing.screenFirstFrame("loop"));
  }
  assert.equal(timing.screenTimings()[0].samples, 20);
});

test("a dev build records nothing, and a reset clears the published table", () => {
  timing.resetScreenTimings();
  globalThis.__DEV__ = true;
  assert.equal(timing.screenFirstFrame("feed"), null, "nothing to measure in dev");
  assert.deepEqual(timing.screenTimings(), []);
  assert.equal(timing.timingsEnabled(), false);
  globalThis.__DEV__ = false;
});

test("the hook marks TTI on the frame after the screen is usable, and once", () => {
  const hook = read("../lib/useObserveScreenReady.ts");
  assert.match(hook, /canMarkObserveInteractive\(\{/, "it still waits for session, theme, splash and focus");
  assert.match(hook, /requestAnimationFrame\(\(\) => \{/, "a commit is not a painted frame");
  assert.match(hook, /if \(marked\.current \|\| !navigation\.isFocused\(\)\) return;/, "a blurred screen never reports ready");
  assert.match(hook, /recordScreenReady\(timing\.current!\)/, "the mark feeds the timing ring");
  assert.match(hook, /void Promise\.resolve\(markInteractive\(\)\)\.catch\(\(\) => \{\}\)/, "and still feeds the SDK when it exists");
});

test("the measurement protocol and the §6 doc agree on how the number is read", () => {
  const measure = read("../scripts/measure-android.mjs");
  const docs = read("../docs/PERFORMANCE.md");
  assert.match(docs, /__WHISPER_SCREEN_TIMINGS__/, "§6 tells the operator what to read");
  assert.match(docs, /medianMs/, "including the fields, so the read is not guesswork");
  assert.match(measure, /__WHISPER_SCREEN_TIMINGS__/, "the script knows the symbol it is collecting");
});
