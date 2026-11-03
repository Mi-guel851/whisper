/**
 * The call card's words — executed against the shipped formatter.
 *
 * The same file exists in the web suite (`tests/call-log-cards.test.mjs`) and
 * both assert the same sentences, because the two people on a call usually
 * read it on different devices. A label that drifts between platforms is a
 * label nobody trusts.
 *
 * What is proven here:
 *
 *   * every server outcome has its own honest wording, from each side;
 *   * declined ≠ missed, cancelled ≠ declined, busy ≠ missed, failed ≠ missed;
 *   * a duration exists only for a call the server says connected, and it is
 *     measured from the pick-up — never from the ring, never from a local
 *     timer;
 *   * the call's TYPE comes from `call_type`, and an untyped row is a voice
 *     call rather than a guess;
 *   * a callback is offered only where the server would accept one, and the
 *     seven-day lock states the real progress.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  callBackRestriction,
  callEntryKind,
  canCallBack,
  connectedIntervalMs,
  describeCallEntry,
  formatConnectedDuration,
} from "../lib/calls/callFormat.ts";

const CALLER = "11111111-1111-4111-8111-111111111111";
const CALLEE = "22222222-2222-4222-8222-222222222222";
const NOW = Date.parse("2026-10-02T10:20:00.000Z");

/** 10:00:00 ring, 10:00:30 picked up, 10:13:04 ended — 12 min 34 sec of talk. */
const base = {
  id: "call-row",
  caller_id: CALLER,
  callee_id: CALLEE,
  started_at: "2026-10-02T10:00:00.000Z",
  answered_at: "2026-10-02T10:00:30.000Z",
  ended_at: "2026-10-02T10:13:04.000Z",
  call_type: "audio",
};

test("an answered call is titled by its type and shows the connected time", () => {
  const voice = describeCallEntry({ ...base, status: "completed" }, CALLER, NOW);
  assert.equal(voice.title, "Voice call");
  assert.equal(voice.status, "Outgoing");
  assert.equal(voice.duration, "12 min 34 sec");
  assert.equal(voice.durationMs, 754_000);
  assert.equal(voice.connected, true);
  assert.equal(voice.tone, "accent");

  const incoming = describeCallEntry({ ...base, status: "completed" }, CALLEE, NOW);
  assert.equal(incoming.status, "Incoming");
  assert.equal(incoming.direction, "incoming");
  assert.equal(incoming.label, "Incoming voice call");

  const video = describeCallEntry({ ...base, status: "completed", call_type: "video" }, CALLEE, NOW);
  assert.equal(video.title, "Video call");
  assert.equal(video.kind, "video");
  assert.equal(video.duration, "12 min 34 sec");
});

test("the type is read from the server, with voice as the honest default", () => {
  assert.equal(callEntryKind({ call_type: "video" }), "video");
  assert.equal(callEntryKind({ call_type: "audio" }), "audio");
  assert.equal(callEntryKind({ call_type: null }), "audio");
  assert.equal(callEntryKind({}), "audio");
  assert.equal(callEntryKind({ call_type: "VIDEO" }), "audio", "no fuzzy matching");
});

test("the duration is the connected interval, not the ring", () => {
  assert.equal(connectedIntervalMs({ ...base, status: "completed" }), 754_000);
  /* started → ended would be 13:04; that number must never be printed. */
  const view = describeCallEntry({ ...base, status: "completed" }, CALLER, NOW);
  assert.notEqual(view.duration, "13 min 4 sec");
});

test("a call that never connected carries no duration, even with an end time", () => {
  const unproven = { ...base, answered_at: null };
  assert.equal(describeCallEntry({ ...unproven, status: "completed" }, CALLER, NOW).duration, null);
  assert.equal(describeCallEntry({ ...unproven, status: "answered" }, CALLER, NOW).duration, null);
  assert.equal(connectedIntervalMs(unproven), null);

  const failed = describeCallEntry(
    { ...base, answered_at: "2026-10-02T10:00:02.000Z", ended_at: "2026-10-02T10:00:27.000Z", status: "failed" },
    CALLER,
    NOW
  );
  assert.equal(failed.status, "Couldn't connect");
  assert.equal(failed.duration, null);
  assert.equal(failed.connected, false);
});

test("every server outcome is worded honestly, from both sides", () => {
  const row = (status) => ({ ...base, answered_at: null, ended_at: "2026-10-02T10:00:20.000Z", status });

  assert.equal(describeCallEntry(row("missed"), CALLEE, NOW).label, "Missed voice call");
  assert.equal(describeCallEntry(row("missed"), CALLER, NOW).label, "No answer");
  assert.equal(describeCallEntry(row("expired"), CALLEE, NOW).status, "Missed");

  assert.equal(describeCallEntry(row("declined"), CALLER, NOW).status, "Declined");
  assert.equal(describeCallEntry(row("declined"), CALLEE, NOW).status, "You declined");
  assert.notEqual(describeCallEntry(row("declined"), CALLEE, NOW).status, "Missed");

  /* Cancelled is its own thing: the caller hung up, nobody refused, the ring
     never ran out. Both sides get the same word and the same neutral tone. */
  for (const viewer of [CALLER, CALLEE]) {
    const view = describeCallEntry(row("canceled"), viewer, NOW);
    assert.equal(view.status, "Cancelled");
    assert.equal(view.label, "Cancelled call");
    assert.equal(view.tone, "neutral");
    assert.equal(view.duration, null);
  }

  const busyCaller = describeCallEntry(row("busy"), CALLER, NOW);
  assert.equal(busyCaller.status, "Busy");
  assert.notEqual(busyCaller.status, "Missed");
  assert.equal(describeCallEntry(row("busy"), CALLEE, NOW).status, "You were busy");
});

test("a ringing row is live, and goes stale honestly", () => {
  const live = { ...base, answered_at: null, ended_at: null, status: "ringing" };
  assert.equal(describeCallEntry(live, CALLER, Date.parse("2026-10-02T10:00:10.000Z")).status, "Calling…");
  assert.equal(describeCallEntry(live, CALLEE, Date.parse("2026-10-02T10:00:10.000Z")).status, "Ringing…");
  const stale = describeCallEntry(live, CALLER, Date.parse("2026-10-02T10:02:00.000Z"));
  assert.equal(stale.status, "No answer");
  assert.equal(stale.stale, true);
});

test("duration sentences read like a sentence", () => {
  assert.equal(formatConnectedDuration(1_000), "1 sec");
  assert.equal(formatConnectedDuration(61_000), "1 min 1 sec");
  assert.equal(formatConnectedDuration(3_930_000), "1 hr 5 min");
  assert.equal(formatConnectedDuration(0), "under a second");
  assert.equal(formatConnectedDuration(-1), null);
});

test("only unanswered incoming calls offer a callback", () => {
  for (const status of ["missed", "expired", "canceled", "declined", "failed"]) {
    assert.equal(canCallBack({ ...base, status }, CALLEE, true), true, `${status} can be called back`);
    assert.equal(canCallBack({ ...base, status }, CALLER, true), false, `${status} caller does not see call back`);
  }
  assert.equal(canCallBack({ ...base, status: "busy" }, CALLEE, true), false);
  assert.equal(canCallBack({ ...base, status: "completed" }, CALLEE, true), false);
  assert.equal(canCallBack({ ...base, status: "missed" }, CALLEE, false), false);
});

test("the seven-day lock states the real progress", () => {
  assert.equal(callBackRestriction(null), null);
  assert.equal(callBackRestriction({ eligible: true, currentRun: 7, requiredDays: 7 }), null);
  assert.equal(
    callBackRestriction({ eligible: false, currentRun: 3, requiredDays: 7, mutualToday: false }),
    "Calls are included with Premium and Gold, or unlock after 7 mutual chat days — 3 of 7 so far."
  );
  assert.match(
    callBackRestriction({ eligible: false, currentRun: 3, requiredDays: 7, mutualToday: true }),
    /Today already counts for both of you\.$/
  );
});
