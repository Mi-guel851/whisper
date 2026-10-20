/**
 * Call cards inside the conversation — executed where it can be, asserted
 * where it cannot.
 *
 * The timeline is the product here, so this file tests the two halves of it:
 *
 *   1. `lib/calls/callFormat.ts` is RUN, not read. Every outcome the server can
 *      write is fed through the shipped formatter, from both participants'
 *      points of view, and the words/duration/tone are checked. That is what
 *      makes "declined is not missed", "cancelled is not declined", "failed is
 *      not missed" and "a duration exists only for a connected call" real
 *      claims rather than comments.
 *   2. The wiring around it is asserted from source: the page loads
 *      `call_type` with the row and keeps the newest calls, the card renders
 *      the type it was given, `set_call_video` is the only way a call becomes a
 *      video call (and only after the camera is actually on), and the callback
 *      honours the seven-day rule instead of dialling into a refusal.
 *
 * Run: node tests/call-log-cards.test.mjs
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";

register("./harness/hooks.mjs", import.meta.url);
const {
  callBackRestriction,
  callEntryKind,
  canCallBack,
  connectedIntervalMs,
  describeCallDetails,
  describeCallEntry,
  formatConnectedDuration,
} = await import("@/lib/calls/callFormat");

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
let failures = 0;
let passes = 0;

function check(name, fn) {
  try {
    fn();
    passes += 1;
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`  FAIL ${name}\n       ${error.message.split("\n")[0]}`);
  }
}

const CALLER = "11111111-1111-4111-8111-111111111111";
const CALLEE = "22222222-2222-4222-8222-222222222222";

/** 10:00:00 ring, 10:00:30 picked up, 10:13:04 hung up — 12 min 34 sec of talk. */
const base = {
  id: "call-row",
  caller_id: CALLER,
  callee_id: CALLEE,
  started_at: "2026-10-02T10:00:00.000Z",
  answered_at: "2026-10-02T10:00:30.000Z",
  ended_at: "2026-10-02T10:13:04.000Z",
  call_type: "audio",
};

const NOW = Date.parse("2026-10-02T10:20:00.000Z");

/* ------------------------------------------------------------------------- */
console.log("\nwhat the card says");
/* ------------------------------------------------------------------------- */

check("an answered voice call is titled 'Voice call' and shows the connected time", () => {
  const view = describeCallEntry({ ...base, status: "completed" }, CALLER, NOW);
  assert.equal(view.title, "Voice call");
  assert.equal(view.kind, "audio");
  assert.equal(view.status, "Outgoing");
  assert.equal(view.duration, "12 min 34 sec");
  assert.equal(view.durationMs, 754_000);
  assert.equal(view.connected, true);
  assert.equal(view.tone, "accent");
  assert.equal(view.direction, "outgoing");
});

check("the same call reads 'Incoming' for the person who was called", () => {
  const view = describeCallEntry({ ...base, status: "completed" }, CALLEE, NOW);
  assert.equal(view.status, "Incoming");
  assert.equal(view.direction, "incoming");
  assert.equal(view.duration, "12 min 34 sec");
  assert.equal(view.label, "Incoming voice call");
});

check("a video call is titled 'Video call' and stays a video call for both sides", () => {
  const row = { ...base, status: "completed", call_type: "video" };
  const caller = describeCallEntry(row, CALLER, NOW);
  const callee = describeCallEntry(row, CALLEE, NOW);
  assert.equal(caller.title, "Video call");
  assert.equal(callee.title, "Video call");
  assert.equal(caller.kind, "video");
  assert.equal(callee.duration, "12 min 34 sec");
  assert.equal(callEntryKind({ call_type: null }), "audio", "an untyped row is audio, not a guess");
  assert.equal(callEntryKind({ call_type: "something" }), "audio");
});

check("the duration is the connected interval — the ring is not talk time", () => {
  /* started 10:00:00 -> ended 10:13:04 is 13 min 4 sec if the clock is wrong. */
  assert.equal(connectedIntervalMs({ ...base, status: "completed" }), 754_000);
  const view = describeCallEntry({ ...base, status: "completed" }, CALLER, NOW);
  assert.notEqual(view.duration, "13 min 4 sec");
});

check("a call that never connected has no duration, even with an end time", () => {
  const unproven = { ...base, answered_at: null };
  const completed = describeCallEntry({ ...unproven, status: "completed" }, CALLER, NOW);
  assert.equal(completed.duration, null);
  assert.equal(completed.connected, false);
  /* A stale `answered` row with no answered_at must not invent one either. */
  assert.equal(describeCallEntry({ ...unproven, status: "answered" }, CALLER, NOW).duration, null);
  assert.equal(connectedIntervalMs({ ...unproven }), null);
});

check("sub-minute calls keep their seconds", () => {
  assert.equal(formatConnectedDuration(1_000), "1 sec");
  assert.equal(formatConnectedDuration(59_000), "59 sec");
  assert.equal(formatConnectedDuration(60_000), "1 min");
  assert.equal(formatConnectedDuration(61_000), "1 min 1 sec");
  assert.equal(formatConnectedDuration(3_600_000), "1 hr");
  assert.equal(formatConnectedDuration(3_930_000), "1 hr 5 min");
  assert.equal(formatConnectedDuration(0), "under a second");
  assert.equal(formatConnectedDuration(-5), null);
  assert.equal(formatConnectedDuration(Number.NaN), null);
});

/* ------------------------------------------------------------------------- */
console.log("\nmissed, declined, cancelled, busy, failed");
/* ------------------------------------------------------------------------- */

check("a missed call is red for the recipient and 'No answer' for the caller", () => {
  const row = { ...base, answered_at: null, ended_at: "2026-10-02T10:00:40.000Z", status: "missed" };
  const callee = describeCallEntry(row, CALLEE, NOW);
  assert.equal(callee.status, "Missed");
  assert.equal(callee.label, "Missed voice call");
  assert.equal(callee.tone, "danger");
  assert.equal(callee.duration, null);

  const caller = describeCallEntry(row, CALLER, NOW);
  assert.equal(caller.status, "No answer");
  assert.equal(caller.label, "No answer");
  assert.equal(caller.tone, "danger");
});

check("declined is clear, is not 'missed', and carries no invented duration", () => {
  const row = { ...base, answered_at: null, ended_at: "2026-10-02T10:00:12.000Z", status: "declined" };
  const caller = describeCallEntry(row, CALLER, NOW);
  const callee = describeCallEntry(row, CALLEE, NOW);
  assert.equal(caller.status, "Declined");
  assert.equal(callee.status, "You declined");
  assert.notEqual(caller.status, "Missed");
  assert.notEqual(callee.status, "Missed");
  assert.equal(caller.duration, null);
  assert.equal(callee.duration, null);
  assert.equal(callee.tone, "neutral", "declining your own call is not a failure");
});

check("cancelled is distinguishable from both missed and declined", () => {
  const row = { ...base, answered_at: null, ended_at: "2026-10-02T10:00:05.000Z", status: "canceled" };
  for (const viewer of [CALLER, CALLEE]) {
    const view = describeCallEntry(row, viewer, NOW);
    assert.equal(view.status, "Cancelled");
    assert.equal(view.label, "Cancelled call");
    assert.notEqual(view.status, "Missed");
    assert.notEqual(view.status, "Declined");
    assert.equal(view.duration, null);
    assert.equal(view.tone, "neutral");
  }
});

check("busy never claims the call was missed", () => {
  const row = { ...base, answered_at: null, ended_at: "2026-10-02T10:00:03.000Z", status: "busy" };
  const caller = describeCallEntry(row, CALLER, NOW);
  const callee = describeCallEntry(row, CALLEE, NOW);
  assert.equal(caller.status, "Busy");
  assert.equal(callee.status, "You were busy");
  assert.equal(caller.duration, null);
  assert.notEqual(caller.status, "Missed");
});

check("picked up but never connected says so, and shows no talk time", () => {
  const row = { ...base, answered_at: "2026-10-02T10:00:02.000Z", ended_at: "2026-10-02T10:00:27.000Z", status: "failed" };
  const view = describeCallEntry(row, CALLER, NOW);
  assert.equal(view.status, "Couldn't connect");
  assert.equal(view.duration, null);
  assert.equal(view.connected, false);
  assert.equal(view.tone, "danger");
});

check("a still-ringing row is live, then honestly expires", () => {
  const live = { ...base, answered_at: null, ended_at: null, status: "ringing" };
  assert.equal(describeCallEntry(live, CALLER, Date.parse("2026-10-02T10:00:10.000Z")).status, "Calling…");
  assert.equal(describeCallEntry(live, CALLEE, Date.parse("2026-10-02T10:00:10.000Z")).status, "Ringing…");
  const stale = describeCallEntry(live, CALLER, Date.parse("2026-10-02T10:02:00.000Z"));
  assert.equal(stale.status, "No answer");
  assert.equal(stale.stale, true);
  assert.equal(describeCallEntry(live, CALLEE, Date.parse("2026-10-02T10:02:00.000Z")).status, "Missed");
});

check("the details panel shows the exact server timestamps", () => {
  const details = describeCallDetails({ ...base, status: "completed" }, CALLER, NOW);
  assert.equal(details.outcome, "Outgoing");
  assert.equal(details.duration, "12 min 34 sec");
  assert.equal(details.connected, true);
  assert.match(details.startedAt, /2026/);
  assert.match(details.answeredAt, /2026/);
  assert.match(details.endedAt, /2026/);
  const missed = describeCallDetails({ ...base, answered_at: null, status: "missed" }, CALLEE, NOW);
  assert.equal(missed.answeredAt, null);
  assert.equal(missed.duration, null);
});

/* ------------------------------------------------------------------------- */
console.log("\ncall back and the seven-day rule");
/* ------------------------------------------------------------------------- */

check("only an unanswered call from the other person offers a callback", () => {
  for (const status of ["missed", "expired", "canceled", "declined", "failed"]) {
    assert.equal(canCallBack({ ...base, status }, CALLEE, true), true, `${status} → call back`);
    assert.equal(canCallBack({ ...base, status }, CALLER, true), false, `${status} → caller has nobody to call back`);
  }
  for (const status of ["completed", "answered", "busy", "ringing"]) {
    assert.equal(canCallBack({ ...base, status }, CALLEE, true), false, `${status} → no callback`);
  }
  assert.equal(canCallBack({ ...base, status: "missed" }, CALLEE, false), false, "not a friend → no callback");
});

check("the lock states the real progress, and an open gate says nothing", () => {
  assert.equal(callBackRestriction(null), null);
  assert.equal(callBackRestriction({ eligible: true, currentRun: 9, requiredDays: 7 }), null);
  const message = callBackRestriction({ eligible: false, currentRun: 3, requiredDays: 7, mutualToday: false });
  assert.equal(message, "Calls unlock after you both chat here for 7 days — 3 of 7 mutual days so far.");
  const withToday = callBackRestriction({ eligible: false, currentRun: 3, requiredDays: 7, mutualToday: true });
  assert.match(withToday, /3 of 7 mutual days so far\. Today already counts for both of you\.$/);
  assert.match(callBackRestriction({ eligible: false, currentRun: 12, requiredDays: 7 }), /7 of 7/);
});

/* ------------------------------------------------------------------------- */
console.log("\nthe card, the page and the data behind them");
/* ------------------------------------------------------------------------- */

const [chat, row, engine, migration, packageJson, nativeFormat, nativeConversation, missedCallActions, formatSource] =
  await Promise.all([
    read("app/chat/[conversationId]/page.tsx"),
    read("components/chat/CallEntryRow.tsx"),
    read("lib/calls/callSession.ts"),
    read("supabase/migrations/202610210001_call_type_and_timeline.sql"),
    read("package.json"),
    read("whisper-native/lib/calls/callFormat.ts"),
    read("whisper-native/app/conversation.tsx"),
    read("whisper-native/lib/missedCallActions.ts"),
    read("lib/calls/callFormat.ts"),
  ]);

check("the page loads the type with the row, newest first", () => {
  assert.match(
    chat,
    /select\("id,caller_id,callee_id,started_at,answered_at,ended_at,status,call_type"\)/,
    "call_type is part of the timeline query"
  );
  assert.match(chat, /\.order\("started_at", \{ ascending: false \}\)[\s\S]{0,400}\.limit\(120\)/, "newest calls, not the oldest 120");
  assert.match(chat, /table: "call_logs"/, "live updates from the membership-gated topic");
  assert.match(chat, /id: `call:\$\{entry\.id\}`/, "one stable carrier id per call row");
  assert.match(chat, /key=\{msg\.id\}/, "React keys are the server ids, so a realtime echo cannot duplicate a card");
});

check("the card renders the type it was given, with details and no invented facts", () => {
  assert.match(row, /data-call-type=\{view\.kind\}/);
  assert.match(row, /data-call-direction=\{view\.direction\}/);
  assert.match(row, /aria-expanded=\{detailsOpen\}/);
  assert.match(row, /view\.title/, "the heading is the formatter's title");
  assert.match(row, /Details/);
  assert.match(row, /Not connected/, "a call with no connection says so in the details");
  assert.match(row, /gate\?: CallBackGate/, "the card accepts the seven-day gate");
  assert.match(row, /callBackRestriction/, "a locked callback says why");
  assert.match(chat, /gate=\{callGate\}/, "the page passes the live gate to every card");
  assert.doesNotMatch(row, /Math\.random|Date\.now\(\) - Date\.parse/, "no local timer is ever a duration");
});

check("a call becomes a video call only through the server, only while it is live", () => {
  assert.match(migration, /add column if not exists call_type text/, "the row carries the kind");
  assert.match(migration, /call_type in \('audio', 'video'\)/, "two kinds, no others");
  assert.match(migration, /create or replace function public\.set_call_video\(p_call_id uuid\)/);
  assert.match(migration, /security definer/, "it runs with the definer's rights, not the caller's");
  assert.match(migration, /revoke all on function public\.set_call_video\(uuid\) from public, anon/);
  assert.match(migration, /grant execute on function public\.set_call_video\(uuid\) to authenticated/);
  assert.match(migration, /if v_log\.status not in \('ringing', 'answered'\) then/, "history cannot be relabelled");
  assert.match(migration, /caller_id = v_me or callee_id = v_me/, "only a participant");
  assert.match(migration, /call_logs_timeline_idx/, "the timeline has a total order");
  assert.doesNotMatch(migration, /grant (update|insert|delete)[^;]*on (table )?public\.call_logs/i, "clients still cannot write rows");

  const toggle = engine.slice(engine.indexOf("toggleVideo = async"), engine.indexOf("openMessageThread"));
  assert.match(toggle, /this\.markVideoCall\(this\.incomingCallId \?\? this\.state\.callId\)/, "the type follows a live camera");
  assert.ok(
    toggle.indexOf('rpc("set_call_video"') === -1,
    "the RPC is not inlined into the toggle; it is the one dedicated method"
  );
  const mark = engine.slice(engine.indexOf("markVideoCall ="), engine.indexOf("toggleVideo = async"));
  assert.match(mark, /rpc\("set_call_video", \{ p_call_id: callId \}\)/);
  assert.match(mark, /this\.videoMarked\.has\(callId\)/, "one write per call, however often the camera is toggled");
  assert.doesNotMatch(engine, /from\("call_logs"\)\s*\.update\([^)]*call_type/, "the client never writes the column");
});

check("both platforms say the same thing about the same call", () => {
  for (const fragment of [
    'status: direction === "outgoing" ? "No answer" : "Missed"',
    'status: direction === "outgoing" ? "Declined" : "You declined"',
    'status: "Cancelled"',
    '"Couldn\'t connect"',
    'kind === "video" ? "Video call" : "Voice call"',
  ]) {
    assert.ok(nativeFormat.includes(fragment), `native formatter carries: ${fragment}`);
    assert.ok(formatSource.includes(fragment), `web formatter carries: ${fragment}`);
  }
});

check("native loads call_type and shows it on the card", () => {
  assert.match(
    nativeConversation,
    /select\("id,caller_id,callee_id,started_at,answered_at,ended_at,status,call_type"\)/,
    "the native timeline reads the same columns"
  );
  assert.match(nativeConversation, /view\.kind === "video" \? "videocam"/, "a real video glyph, not an emoji");
  assert.match(nativeConversation, /callBackRestriction=\{callBackRestriction\}/, "the same lock sentence as the web");
  assert.match(nativeConversation, /entry=\{item\.call\}/, "the details panel reads the row, not the view");
});

check("a Call back from the shade obeys the gate before it dials", () => {
  assert.match(missedCallActions, /conversation_call_eligibility/);
  assert.match(missedCallActions, /const locked = callBackRestriction\(gate\)/);
  assert.match(missedCallActions, /if \(locked\) \{[\s\S]{0,200}return \{ status: "failed", message: locked \}/);
  assert.ok(
    missedCallActions.indexOf("callBackRestriction(gate)") < missedCallActions.indexOf("startCall({ conversationId, peerId })"),
    "the gate is read before the call is placed"
  );
});

check("the new suite actually runs", () => {
  assert.match(packageJson, /call-log-cards\.test\.mjs/, "npm test includes this file");
});

/* ------------------------------------------------------------------------- */
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) {
  console.error("call-log-cards: FAILED");
  process.exitCode = 1;
}
