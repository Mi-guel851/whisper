/**
 * EXECUTE THE CALL-CARD MIGRATION AGAINST POSTGRES (PGlite).
 *
 * The source guards in `tests/call-log-cards.test.mjs` prove the lines exist.
 * This file proves they DO something: the migration is applied twice to a real
 * database, and `set_call_video` is called as the caller, as the callee, as an
 * outsider and as nobody.
 *
 * What is being protected:
 *
 *   * every existing call row becomes an audio call, with no data loss;
 *   * the kind is one of two values and cannot be anything else;
 *   * a participant can record a camera on a live call, once, and the second
 *     write is a no-op rather than a rewrite;
 *   * a non-participant learns nothing (the same error as a call that does not
 *     exist), and an anonymous caller is refused;
 *   * a finished call cannot be relabelled — history stays history.
 *
 * Stays out of the app dependency tree: `npm i --no-save --no-package-lock
 * @electric-sql/pglite`, then `npm run test:sql`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log("SKIP sql: call-log cards — install @electric-sql/pglite to run this check");
  process.exit(0);
}

const migration = readFileSync(
  new URL("../../supabase/migrations/202610210001_call_type_and_timeline.sql", import.meta.url),
  "utf8"
);

const CALLER = "11111111-1111-4111-8111-111111111111";
const CALLEE = "22222222-2222-4222-8222-222222222222";
const OUTSIDER = "33333333-3333-4333-8333-333333333333";
const CONVERSATION = "44444444-4444-4444-8444-444444444444";

const pass = (label) => console.log(`  ok   ${label}`);
const db = new PGlite();

/* The smallest schema the migration actually touches. Real names, real types:
   a test that ran against a friendlier table would prove nothing. */
await db.exec(`
  create role anon;
  create role authenticated;
  create schema auth;

  create function auth.uid() returns uuid
  language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;

  create table public.profiles (id uuid primary key);
  create table public.conversations (
    id uuid primary key,
    user_a uuid not null references public.profiles(id),
    user_b uuid not null references public.profiles(id)
  );
  create table public.call_logs (
    id uuid primary key default gen_random_uuid(),
    call_id uuid,
    conversation_id uuid not null references public.conversations(id) on delete cascade,
    caller_id uuid not null references public.profiles(id),
    callee_id uuid not null references public.profiles(id),
    started_at timestamptz not null default now(),
    answered_at timestamptz,
    ended_at timestamptz,
    missed boolean not null default false,
    status text not null default 'ringing',
    created_at timestamptz not null default now(),
    check (caller_id <> callee_id)
  );
  create unique index call_logs_call_id_key on public.call_logs (call_id) where call_id is not null;
  create index call_logs_conversation_idx on public.call_logs (conversation_id, started_at desc);

  insert into public.profiles (id) values
    ('${CALLER}'), ('${CALLEE}'), ('${OUTSIDER}');
  insert into public.conversations (id, user_a, user_b)
    values ('${CONVERSATION}', '${CALLER}', '${CALLEE}');

  /* One call from before this migration — the row that must survive intact. */
  insert into public.call_logs (id, call_id, conversation_id, caller_id, callee_id, status, started_at, answered_at, ended_at)
  values (
    '55555555-5555-4555-8555-555555555555',
    '66666666-6666-4666-8666-666666666666',
    '${CONVERSATION}', '${CALLER}', '${CALLEE}', 'completed',
    now() - interval '1 hour', now() - interval '59 minutes', now() - interval '30 minutes'
  );

  /* A live call to mark, a finished one to try to rewrite, and a call that
     belongs to two other people. */
  insert into public.call_logs (id, call_id, conversation_id, caller_id, callee_id, status)
  values (
    '77777777-7777-4777-8777-777777777777',
    '88888888-8888-4888-8888-888888888888',
    '${CONVERSATION}', '${CALLER}', '${CALLEE}', 'answered'
  );
  insert into public.call_logs (id, call_id, conversation_id, caller_id, callee_id, status, ended_at)
  values (
    '99999999-9999-4999-8999-999999999999',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '${CONVERSATION}', '${CALLER}', '${CALLEE}', 'declined', now()
  );
`);

/* Applied twice: a staged rollout always replays. */
await db.exec(migration);
await db.exec(migration);
pass("migration applies twice without error");

const as = async (userId, sql, params = []) => {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId ?? ""]);
  return db.query(sql, params);
};

/* ------------------------------------------------------------------------- */
console.log("\n1. existing rows become audio calls, and the column is required");
/* ------------------------------------------------------------------------- */

const backfilled = await db.query("select call_type from public.call_logs where id = '55555555-5555-4555-8555-555555555555'");
assert.equal(backfilled.rows[0].call_type, "audio", "a call from before the migration is a voice call");
assert.ok(backfilled.rows[0].call_type, "and is not null");
pass("a pre-existing call row survives as call_type = 'audio'");

const defaulted = await db.query(`
  insert into public.call_logs (conversation_id, caller_id, callee_id, status)
  values ('${CONVERSATION}', '${CALLER}', '${CALLEE}', 'ringing')
  returning call_type
`);
assert.equal(defaulted.rows[0].call_type, "audio", "a new row without a kind is a voice call");
pass("the default is audio, not null");

await assert.rejects(
  () => db.exec("update public.call_logs set call_type = 'hologram' where caller_id = '" + CALLER + "'"),
  /call_logs_call_type_check|violates check constraint/
);
pass("the database refuses a third kind");

/* ------------------------------------------------------------------------- */
console.log("\n2. a participant marks a live call as video, exactly once");
/* ------------------------------------------------------------------------- */

const RINGING = "77777777-7777-4777-8777-777777777777";
const RING_CALL_ID = "88888888-8888-4888-8888-888888888888";

const first = await as(CALLER, "select public.set_call_video($1) as receipt", [RING_CALL_ID]);
assert.equal(first.rows[0].receipt.call_type, "video");
assert.equal(first.rows[0].receipt.changed, true);
pass("the caller turns the camera on and the row becomes a video call");

const again = await as(CALLER, "select public.set_call_video($1) as receipt", [RING_CALL_ID]);
assert.equal(again.rows[0].receipt.call_type, "video");
assert.equal(again.rows[0].receipt.ignored, true, "the second write is a no-op, not a rewrite");
pass("a repeat write is idempotent");

const byCallee = await as(CALLEE, "select public.set_call_video($1) as receipt", [RING_CALL_ID]);
assert.equal(byCallee.rows[0].receipt.call_type, "video");
pass("the other participant reads the same fact");

const stored = await db.query("select call_type from public.call_logs where id = $1", [RINGING]);
assert.equal(stored.rows[0].call_type, "video");
pass("the row itself carries it (so a reload shows the same card)");

/* ------------------------------------------------------------------------- */
console.log("\n3. history cannot be relabelled");
/* ------------------------------------------------------------------------- */

const finished = "99999999-9999-4999-8999-999999999999";
const declinedCallId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const late = await as(CALLEE, "select public.set_call_video($1) as receipt", [declinedCallId]);
assert.equal(late.rows[0].receipt.ignored, true);
assert.equal(late.rows[0].receipt.call_type, "audio");
const finishedRow = await db.query("select call_type from public.call_logs where id = $1", [finished]);
assert.equal(finishedRow.rows[0].call_type, "audio", "a declined call stays a voice call, whatever arrives late");
pass("a finished call keeps the type it ended with");

/* ------------------------------------------------------------------------- */
console.log("\n4. authorization: participants only, and no anonymous writes");
/* ------------------------------------------------------------------------- */

await as(OUTSIDER, "select 1");
await assert.rejects(
  () => as(OUTSIDER, "select public.set_call_video($1)", [RING_CALL_ID]),
  /Call not found/
);
pass("an outsider gets the same answer as a call that does not exist");

await assert.rejects(
  () => as(OUTSIDER, "select public.set_call_video($1)", ["bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]),
  /Call not found/
);
pass("an unknown call id reveals nothing");

await as(null, "select 1");
await assert.rejects(
  () => as(null, "select public.set_call_video($1)", [RING_CALL_ID]),
  /Not authenticated/
);
pass("signed out cannot mark anything");

const grants = await db.query(`
  select has_function_privilege('authenticated', 'public.set_call_video(uuid)', 'execute') as auth_ok,
         has_function_privilege('anon', 'public.set_call_video(uuid)', 'execute') as anon_ok
`);
assert.equal(grants.rows[0].auth_ok, true, "signed-in users may call it");
assert.equal(grants.rows[0].anon_ok, false, "anonymous callers may not");
pass("the execute grant is for authenticated only");

/* ------------------------------------------------------------------------- */
console.log("\n5. the timeline index");
/* ------------------------------------------------------------------------- */

const indexes = await db.query(`
  select indexname, indexdef from pg_indexes
  where schemaname = 'public' and tablename = 'call_logs'
`);
const timeline = indexes.rows.find((row) => row.indexname === "call_logs_timeline_idx");
assert.ok(timeline, "call_logs_timeline_idx exists");
assert.match(timeline.indexdef, /conversation_id, started_at DESC, id/, "and it is the total order the timeline sorts by");
pass("the timeline read is indexed with a stable tie-break");

await db.close();
console.log("\ncall-log cards: all checks passed");
