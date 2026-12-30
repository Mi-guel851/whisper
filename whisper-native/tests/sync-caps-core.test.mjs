import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  EVIDENCE_SYNC_MIN_INTERVAL_MS,
  REVALIDATE_MIN_INTERVAL_MS,
  ROUTINE_SYNC_MIN_INTERVAL_MS,
  revalidationDue,
  syncDecision,
} from "../lib/localFirst/syncCapsCore.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const T = 1_000_000;

test("first sync always runs; explicit refresh and background always run", () => {
  for (const reason of ["foreground", "push", "event", "refresh", "background"]) {
    assert.deepEqual(syncDecision(reason, 0, T), { run: true }, reason);
  }
  assert.deepEqual(syncDecision("refresh", T, T + 1), { run: true });
  assert.deepEqual(syncDecision("background", T, T + 1), { run: true });
});

test("routine reasons drop inside the routine interval", () => {
  for (const reason of ["foreground", "subscribed", "resume"]) {
    assert.deepEqual(syncDecision(reason, T, T + ROUTINE_SYNC_MIN_INTERVAL_MS - 1),
      { run: false, retryAfterMs: null }, reason);
    assert.deepEqual(syncDecision(reason, T, T + ROUTINE_SYNC_MIN_INTERVAL_MS), { run: true }, reason);
  }
});

test("evidence reasons defer to one trailing run inside the evidence interval", () => {
  for (const reason of ["push", "event", "coalesced"]) {
    assert.deepEqual(syncDecision(reason, T, T + 5_000),
      { run: false, retryAfterMs: EVIDENCE_SYNC_MIN_INTERVAL_MS - 5_000 }, reason);
    assert.deepEqual(syncDecision(reason, T, T + EVIDENCE_SYNC_MIN_INTERVAL_MS), { run: true }, reason);
  }
});

test("revalidation windows are due at most every interval", () => {
  assert.equal(revalidationDue(0, T), true);
  assert.equal(revalidationDue(T, T + REVALIDATE_MIN_INTERVAL_MS - 1), false);
  assert.equal(revalidationDue(T, T + REVALIDATE_MIN_INTERVAL_MS), true);
});

test("sync.ts wires caps, single trailing timer and revalidation gate", () => {
  const sync = read("../lib/localFirst/sync.ts");
  assert.match(sync, /syncDecision\(reason, lastSuccessfulSyncAt, Date\.now\(\)\)/);
  assert.match(sync, /scheduleTrailingSync\(owner, decision\.retryAfterMs\)/);
  assert.match(sync, /if \(trailingSyncTimer && trailingSyncOwner === owner\) return;/);
  assert.match(sync, /revalidationDue\(lastRevalidatedAt, Date\.now\(\)\)/);
  assert.doesNotMatch(sync, /ROUTINE_SYNC_MIN_INTERVAL_MS = 60_000/);
});
