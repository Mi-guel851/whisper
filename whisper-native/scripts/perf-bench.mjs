#!/usr/bin/env node
/**
 * PERF BENCH — reproducible JS-logic measurements for the hot pure cores.
 *
 * Run:  node --experimental-strip-types scripts/perf-bench.mjs
 *
 * WHAT THIS IS: wall-clock measurements of the pure functions that sit on
 * per-render / per-list hot paths (badge batching, search filtering, and the
 * notifications row-lookup algorithm replaced in the 2026-10 perf pass), run
 * on THIS machine's Node. They exist so a change to those functions has a
 * before/after number instead of a vibe.
 *
 * WHAT THIS IS NOT: device performance. No FPS, no startup time, no frame
 * budget can be measured in this sandbox — those need the release APK on
 * physical hardware (see docs/PERFORMANCE.md for the protocol). Nothing
 * here should ever be quoted as an on-device figure.
 */
import { performance } from "node:perf_hooks";

import { createVerifiedCache, idsNeedingVerification, chunkIds } from "../lib/verifiedCore.ts";
import { filterFallbackRows } from "../lib/feedSearchCore.ts";

function bench(name, fn, iterations) {
  for (let i = 0; i < Math.min(200, iterations / 10); i++) fn();
  const start = performance.now();
  for (let i = 0; i < iterations; i++) fn();
  const ms = performance.now() - start;
  const per = ms / iterations;
  console.log(
    `${name.padEnd(58)} ${iterations.toString().padStart(7)} iters  ${ms.toFixed(1).padStart(9)} ms  ${per.toFixed(4)} ms/op`
  );
  return per;
}

const ids = Array.from({ length: 10_000 }, (_, i) => `user-${i}`);
const cache = createVerifiedCache();
cache.apply(ids.slice(0, 5_000), new Set(ids.slice(0, 5_000)), 1_700_000_000_000);

bench("verifiedCore: idsNeedingVerification over 10k ids", () => {
  idsNeedingVerification(ids, cache, 1_700_000_100_000);
}, 2_000);

bench("verifiedCore: chunkIds 10k ids @200", () => {
  chunkIds(ids);
}, 2_000);

const rows = Array.from({ length: 2_000 }, (_, i) => ({
  id: `post-${i}`,
  body: `whisper number ${i} about topic${i % 40} and feelings`,
  topic: `topic${i % 40}`,
}));

bench("feedSearchCore: filterFallbackRows over 2k posts", () => {
  filterFallbackRows(rows, { topic: null, search: "feelings" });
}, 1_000);

/* The notifications row-lookup, before and after. The screen used to call
   `hints.find(h => h.message_id === item.id)` once per row per render:
   O(rows x hints) on every cell. It now builds one Map per hints change.
   Both shapes are measured over the same data so the claim is a number. */
const hintRows = Array.from({ length: 300 }, (_, i) => ({ message_id: `m-${i}`, hint: `hint ${i}` }));
const rowIds = Array.from({ length: 300 }, (_, i) => `m-${i}`);

bench("notifications lookup BEFORE: find() per row (300 rows)", () => {
  for (const id of rowIds) hintRows.find((h) => h.message_id === id);
}, 2_000);

const hintMap = new Map(hintRows.map((h) => [h.message_id, h]));
bench("notifications lookup AFTER: Map.get per row (300 rows)", () => {
  for (const id of rowIds) hintMap.get(id);
}, 2_000);

console.log("\nNode:", process.version, "| Platform:", process.platform, process.arch);
console.log("Reminder: logic timings only — device figures need the release APK (docs/PERFORMANCE.md).");
