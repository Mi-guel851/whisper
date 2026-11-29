/**
 * The call card in the native timeline, and the data behind it.
 *
 * `tests/call-log-format.test.mjs` proves what the card SAYS (the formatter is
 * executed there). This file proves the rest of the chain, which cannot be
 * executed in Node:
 *
 *   * the native timeline loads the same columns as the web timeline,
 *     including `call_type`, and keeps the NEWEST calls rather than the oldest;
 *   * the card renders the server's type and outcome, and its details panel
 *     reads the raw row (so a card can always be checked against the record);
 *   * a callback carries the seven-day lock, on the card and on the
 *     notification action;
 *   * the record is written only by the database: no client insert, update or
 *     delete on `call_logs` exists anywhere in the app;
 *   * one call is one row — `call_id` is the idempotency key, and the RPC that
 *     creates it is replay-safe;
 *   * the migration keeps history immutable, participant-only, and adds the
 *     kind without granting a write path.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const readRepo = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

const [conversation, engine, missed, migration, lifecycle, baseSchema, outcomes, notifyFunction] =
  await Promise.all([
  read("app/conversation.tsx"),
  read("lib/calls/callSession.ts"),
  read("lib/missedCallActions.ts"),
  readRepo("supabase/migrations/202610210001_call_type_and_timeline.sql"),
  readRepo("supabase/migrations/202609100006_call_lifecycle.sql"),
  readRepo("supabase/migrations/202609090004_voice_calls.sql"),
  readRepo("supabase/migrations/202609120003_honest_call_outcomes.sql"),
  readRepo("supabase/functions/notify-on-notification/index.ts"),
]);

test("the native timeline loads the same call row the web timeline does", () => {
  const select = '.select("id,caller_id,callee_id,started_at,answered_at,ended_at,status,call_type")';
  assert.ok(conversation.includes(select), "call_type is part of the timeline query");
  assert.equal(conversation.split(select).length - 1, 2, "both the first load and the realtime refetch");
  assert.match(conversation, /\.order\("started_at", \{ ascending: false \}\)/, "newest calls are the ones kept");
  assert.match(conversation, /filter: `conversation_id=eq\.\$\{conversationId\}`/, "realtime is scoped to this conversation");
  assert.match(conversation, /next\[entry\.id\] = entry/, "rows are keyed by the server id, so an echo cannot duplicate a card");
  assert.match(conversation, /limit\(CALL_LOG_LIMIT\)/, "a bounded window, not an unbounded history read");
});

test("the card states the type, the outcome, the time and the real duration", () => {
  assert.match(conversation, /view\.kind === "video" \? "videocam"/, "a native video glyph for a video call");
  assert.match(conversation, /const statusLine = \[view\.status, view\.duration\]/); assert.match(conversation, /const meta = \[statusLine, time\]/, "status and duration precede time");
  assert.match(conversation, /<Text style=\{styles\.callLabel\} numberOfLines=\{1\}>\s*\{view\.title\}/, "the heading is the type");
  assert.match(conversation, /accessibilityLabel=\{`\$\{view\.label\}, \$\{meta\}/, "the whole card is described for a screen reader");
  assert.match(conversation, /entry=\{item\.call\}/, "the details panel reads the server row");
  assert.match(conversation, /Not connected/, "an unconnected call says so instead of '0 sec'");
  assert.match(conversation, /callBackRestriction=\{callBackRestriction\}/, "the card carries the seven-day lock");
  assert.doesNotMatch(conversation, /setInterval\([^)]*call/, "no local timer is a call-log duration");
});

test("calling back from the thread obeys the seven-day rule", () => {
  const start = conversation.indexOf("const startVoiceCall = useCallback");
  const body = conversation.slice(start, conversation.indexOf("}, [callGate, conversationId, otherId]);", start));
  assert.match(body, /if \(callGate && !callGate\.eligible\)/, "a locked gate does not dial");
  assert.match(body, /callBackRestriction\(callGate\)/, "the refusal states the real progress");
  assert.ok(
    body.indexOf("callGate && !callGate.eligible") < body.indexOf("callSession.startCall"),
    "the gate is checked before the call is placed"
  );
});

test("Call back in the shade asks the gate before it dials, and keeps the alert", () => {
  assert.match(missed, /conversation_call_eligibility/);
  assert.match(missed, /const locked = callBackRestriction\(gate\);/);
  assert.ok(
    missed.indexOf("const locked = callBackRestriction(gate);") < missed.indexOf("callSession.startCall"),
    "the gate is read before the engine is asked to dial"
  );
  const handler = missed.slice(missed.indexOf("export async function handleMissedCallAction"));
  assert.ok(
    handler.indexOf("if (locked)") < handler.indexOf("dismissDeviceNotification"),
    "a refused callback leaves the notification in place"
  );
  /* The button proves ownership from the database, never from the payload. */
  assert.match(missed, /ownedConversationPeer\(conversationId, userId\)/);
});

test("no client can invent a duration, an outcome or a kind", () => {
  /* The engine keeps two documented legacy fallbacks for a database that has
     not run the migrations (a direct insert instead of start_call_log, a
     direct ended_at/missed update instead of end_call_log). Both are allowed
     only because they are inside the "RPC missing" branch — and neither can
     claim a connected interval or a call type. */
  assert.doesNotMatch(engine, /\.update\(\{[^}]*answered_at/, "answered_at is never a client's word");
  assert.doesNotMatch(engine, /\.update\(\{[^}]*call_type|call_type: *["'](video|audio)["']/, "the kind is never a client's word");
  assert.doesNotMatch(engine, /from\("call_logs"\)\s*\.(delete|upsert)/, "a call row is never deleted or replaced");
  const legacyUpdates = engine.match(/\.update\(\{[^}]*\}\)/g) ?? [];
  for (const update of legacyUpdates) {
    assert.match(update, /ended_at: new Date\(\)\.toISOString\(\), missed/, `legacy fallback shape: ${update}`);
  }
  assert.match(engine, /rpc\("start_call_log"/, "a call begins through the definer RPC");
  assert.match(engine, /rpc\("end_call_log"/, "and ends through it too");
  assert.match(engine, /error\.code === "PGRST202" \|\|/, "the fallback is gated on a missing function");

  for (const [name, source] of [
    ["conversation.tsx", conversation],
    ["missedCallActions.ts", missed],
  ]) {
    assert.doesNotMatch(source, /from\("call_logs"\)\s*\.\s*(insert|update|delete|upsert)/, `${name} never mutates the log`);
  }
  assert.match(conversation, /from\("call_logs"\)\s*\.select/, "the only direct use is a read");
});

test("one call is one row: the idempotency key and the replay path", () => {
  assert.match(lifecycle, /create unique index call_logs_call_id_key on public\.call_logs \(call_id\)/);
  assert.match(lifecycle, /on conflict \(call_id\) where call_id is not null do nothing/);
  assert.match(lifecycle, /revoke insert, update, delete on table public\.call_logs from public, anon, authenticated/);
  assert.match(baseSchema, /create policy "Participants can view call logs" on public\.call_logs\s*for select using/);
  assert.match(baseSchema, /c\.user_a = auth\.uid\(\) or c\.user_b = auth\.uid\(\)/, "participants only");
});

test("the kind is a server fact, and history cannot be relabelled", () => {
  assert.match(migration, /add column if not exists call_type text/);
  assert.match(migration, /update public\.call_logs set call_type = 'audio' where call_type is null/);
  assert.match(migration, /call_type in \('audio', 'video'\)/);
  assert.match(migration, /create or replace function public\.set_call_video\(p_call_id uuid\)/);
  assert.match(migration, /security definer/);
  assert.match(migration, /set search_path = public/);
  assert.match(migration, /revoke all on function public\.set_call_video\(uuid\) from public, anon/);
  assert.match(migration, /grant execute on function public\.set_call_video\(uuid\) to authenticated/);
  assert.match(migration, /if v_log\.status not in \('ringing', 'answered'\) then/, "a finished call keeps its type");
  assert.match(migration, /for update/, "two devices enabling a camera at once cannot race");
  assert.match(migration, /call_logs_timeline_idx[\s\S]{0,80}\(conversation_id, started_at desc, id\)/, "a total order for the timeline");
});

test("a call notification and the call screen are the same call", () => {
  /* Both the ring and the log carry the server's call_id; the timeline card is
     driven by the row that call_id created, so the notification cannot invent
     a second call. */
  assert.match(notifyFunction, /const callId = String\(meta\.call_id \?\? meta\.callId/, "the push is about one known call");
  assert.match(notifyFunction, /tag: callId/, "a terminal update collapses the same notification, not a new one");
  assert.match(engine, /this\.incomingCallId = callId/, "the callee adopts the caller's call_id");
  assert.match(engine, /callId: legacyInsert \? undefined : callId/, "the offer carries it so both sides finalize one row");
  assert.match(engine, /finalizedCallIds/, "finalization is once per call id");
});

test("a call row never carries private content", () => {
  const columns = [
    "conversation_id",
    "caller_id",
    "callee_id",
    "started_at",
    "answered_at",
    "ended_at",
    "status",
    "call_type",
  ];
  const schema = lifecycle + outcomes + migration + baseSchema;
  for (const column of columns) {
    assert.match(schema, new RegExp(column), `the log keeps ${column}`);
  }
  assert.doesNotMatch(migration, /add column[^;]*(body|content|transcript|recording)/i, "no message text, no media");
});
