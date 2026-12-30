import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { FIRST_SWEEP_MS, isExpiredScratch, isOwnScratchFile, SCRATCH_MAX_AGE_MS } from "../lib/cacheHygiene.ts";

/**
 * CACHE HYGIENE — the rules, executed rather than described.
 *
 * The app writes scratch files into `FileSystem.cacheDirectory` and nothing
 * ever removed them. The sweep that fixes that shares the directory with Metro,
 * expo-image, the WebView and every native library, so the *interesting* half
 * of this module is what it refuses to touch:
 *
 *   - a file it did not create is never deleted, whatever else is true of it;
 *   - a file with no readable timestamp is never deleted;
 *   - a file younger than the window is never deleted, so an interrupted share
 *     or upload is still there when the user comes back to it.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const NOW = Date.UTC(2026, 9, 6, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

test("only this app's own scratch files are ever candidates", () => {
  for (const name of ["whisper-image-12.jpg", "whisper-photo-1.jpg", "whisper-sticker-1-a.tmp", "sticker-1.png", "viewonce-2-a.jpg"]) {
    assert.ok(isOwnScratchFile(name), `${name} is ours`);
  }
  /* The neighbours are the important half: these belong to other libraries, and
     one wrong prefix here corrupts somebody else's cache. */
  for (const name of ["expo-image-cache-1", "cache.db", "libhermes.so", ".tmp", "sticker", "whisper-", "images/whisper-image-1.jpg"]) {
    assert.equal(isOwnScratchFile(name), false, `${name} must be left alone`);
  }
});

test("a file is deleted only once it is provably old", () => {
  const fresh = NOW - 2 * DAY;
  const stale = NOW - 30 * DAY;

  assert.equal(isExpiredScratch("whisper-photo-1.jpg", fresh, NOW), false);
  assert.equal(isExpiredScratch("whisper-photo-1.jpg", stale, NOW), true);

  /* A file that is exactly at the boundary stays: `>` not `>=`, so a clock skew
     of a few milliseconds cannot delete something written moments ago. */
  assert.equal(isExpiredScratch("whisper-photo-1.jpg", NOW - SCRATCH_MAX_AGE_MS, NOW), false);

  /* No timestamp, no deletion — a failed stat must never become a delete. */
  assert.equal(isExpiredScratch("whisper-photo-1.jpg", null, NOW), false);
  assert.equal(isExpiredScratch("whisper-photo-1.jpg", undefined, NOW), false);
  assert.equal(isExpiredScratch("whisper-photo-1.jpg", Number.NaN, NOW), false);

  /* And an old file that is not ours is still not ours. */
  assert.equal(isExpiredScratch("cache.db", stale, NOW), false);
});

test("the window is longer than any single interaction, and the sweep is after-idle work", () => {
  /* One week: every file in the list is consumed within one interaction, so the
     window is pure insurance for an interrupted upload. */
  assert.ok(SCRATCH_MAX_AGE_MS >= 7 * DAY, "at least a week");
  assert.ok(SCRATCH_MAX_AGE_MS <= 30 * DAY, "but storage is actually reclaimed");

  /* Never during the launch: the sweep is disk IO and has no user waiting. */
  assert.ok(FIRST_SWEEP_MS >= 2_000, "the sweep waits for the launch to leave the screen");
  assert.match(read("../lib/cacheHygiene.ts"), /LAUNCH TRIAGE: after-idle work, not must-before-first-screen/);

  const sweep = read("../lib/cacheSweep.ts");
  /* Deleted one file at a time, never a tree. */
  assert.match(sweep, /if \(!info\.exists \|\| info\.isDirectory\) continue;/);
  assert.match(sweep, /await FileSystem\.deleteAsync\(uri, \{ idempotent: true \}\);/);
  assert.doesNotMatch(sweep, /FileSystem\.deleteAsync\(directory/);
  /* Guarded end to end: a cache that cannot be read is not an error. */
  assert.match(sweep, /const directory = FileSystem\.cacheDirectory;\n  if \(!directory \|\| typeof FileSystem\.readDirectoryAsync !== "function"\) return 0;/);
  assert.match(sweep, /} catch \{\n    return 0;\n  }/);
  assert.match(sweep, /if \(scheduled\) return \(\) => \{\};/);
});

test("the sweep is wired to the root, once per launch", () => {
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /import \{ startCacheSweep \} from "@\/lib\/cacheSweep";/);
  assert.match(layout, /const stopSweep = startCacheSweep\(\);/);
  /* Torn down with the outbox registration it sits beside. */
  assert.match(layout, /stop\?\.\(\);\n      stopSweep\(\);/);
  /* No native module import above it can leak into the launch path: the module
     is only reachable from an effect. */
  assert.match(layout, /startNetworkMonitor/);
});
