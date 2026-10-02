import assert from "node:assert/strict";
import { test } from "node:test";

import { canCallBack, describeCallEntry } from "../lib/calls/callFormat.ts";

const CALLER = "11111111-1111-4111-8111-111111111111";
const CALLEE = "22222222-2222-4222-8222-222222222222";
const base = {
  id: "call-row",
  caller_id: CALLER,
  callee_id: CALLEE,
  started_at: "2026-10-02T10:00:00.000Z",
  answered_at: null,
  ended_at: "2026-10-02T10:00:20.000Z",
};

test("the thread labels each server outcome from each participant's perspective", () => {
  assert.equal(describeCallEntry({ ...base, status: "missed" }, CALLEE).label, "Missed voice call");
  assert.equal(describeCallEntry({ ...base, status: "missed" }, CALLER).label, "No answer");
  assert.equal(describeCallEntry({ ...base, status: "declined" }, CALLER).label, "Call declined");
  assert.equal(describeCallEntry({ ...base, status: "declined" }, CALLEE).label, "Declined voice call");
  assert.equal(describeCallEntry({ ...base, status: "canceled" }, CALLER).label, "Cancelled call");
  assert.equal(describeCallEntry({ ...base, status: "canceled" }, CALLEE).label, "Missed voice call");
  assert.equal(describeCallEntry({ ...base, status: "busy" }, CALLER).label, "Busy — on another call");
  assert.equal(describeCallEntry({ ...base, status: "busy" }, CALLEE).label, "Call attempted while you were busy");
});

test("a failed connection never claims talk time, while a completed call shows it", () => {
  const failed = describeCallEntry({ ...base, status: "failed" }, CALLER);
  assert.equal(failed.label, "Couldn't connect");
  assert.equal(failed.duration, null);

  const completed = describeCallEntry({ ...base, status: "completed" }, CALLER);
  assert.equal(completed.label, "Outgoing voice call");
  assert.equal(completed.duration, "0:20");
});

test("only incoming missed/declined/canceled/failed calls offer a callback", () => {
  for (const status of ["missed", "expired", "canceled", "declined", "failed"]) {
    assert.equal(canCallBack({ ...base, status }, CALLEE, true), true, `${status} can be called back`);
    assert.equal(canCallBack({ ...base, status }, CALLER, true), false, `${status} caller does not see call back`);
  }
  assert.equal(canCallBack({ ...base, status: "busy" }, CALLEE, true), false);
  assert.equal(canCallBack({ ...base, status: "completed" }, CALLEE, true), false);
  assert.equal(canCallBack({ ...base, status: "missed" }, CALLEE, false), false);
});
