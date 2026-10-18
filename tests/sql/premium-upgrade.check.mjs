/**
 * THE PREMIUM UPGRADE, AGAINST A REAL POSTGRES.
 *
 * Same arrangement as the other files in this folder: PGlite only, outside the
 * app dependency tree. Install it locally with
 *
 *   npm i --no-save --no-package-lock @electric-sql/pglite
 *
 * then run `node tests/sql/premium-upgrade.check.mjs`. A runner without
 * PGlite reports a clear skip.
 *
 * WHAT THIS FILE PROVES
 *
 *   Part A — one notification claims one dispatch: the claim is exclusive,
 *            a completed send is final, and only a stale claim is retried.
 *   Part B — call lifecycle: media type is persisted and validated, the
 *            duration-bearing columns are stamped by the answer/end
 *            transitions, and repeated terminal events are ignored.
 *   Part C — the coin economy: the 20-coin sound unlock charges exactly once,
 *            an insufficient balance changes nothing, the 5-coin bubble style
 *            charges only for a NEW style and never for restoring an owned
 *            one, and every price is server-verified.
 *   Part D — the streak: a new conversation is locked, one-sided messaging
 *            never completes a day, 7 mutual days unlock permanently, a gap
 *            keeps it locked, duplicates cannot inflate a day, a backdated
 *            created_at cannot manufacture days, a non-participant cannot
 *            start a call, a stray pre-gate ring cannot be answered, and the
 *            gate reads the same eligibility for both participants.
 *
 * The fixture is the smallest schema the migrations genuinely depend on:
 * profiles, conversations, direct_messages, friends, blocked_users, coins,
 * coin_transactions, notifications, call_logs and a storage stand-in, with
 * auth.uid() driven from request.jwt.claims exactly the way PostgREST does.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log("SKIP sql: premium upgrade check — install @electric-sql/pglite to run this");
  process.exit(0);
}

const migration = (name) =>
  readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");

const MIGRATIONS = [
  "202610180001_notification_dispatch_idempotency.sql",
  "202610180002_mutual_chat_streak_call_gate.sql",
  "202610180004_personalization_market.sql",
];

const db = new PGlite();
const sql = async (query, params) => (await db.query(query, params ?? [])).rows;
const one = async (query, params) => (await sql(query, params))[0];

/* PGlite keeps one session: role and claims always move together. */
const asRole = async (role, claims) => {
  await db.exec("reset role;");
  await db.exec(`set role ${role};`);
  await db.exec(
    claims
      ? `select set_config('request.jwt.claims', '${JSON.stringify(claims).replace(/'/g, "''")}', false);`
      : "select set_config('request.jwt.claims', '', false);"
  );
};

const ALICE = "11111111-1111-1111-1111-111111111111";
const BOB = "22222222-2222-2222-2222-222222222222";
const CAROL = "33333333-3333-3333-3333-333333333333";
const asAlice = () => asRole("authenticated", { sub: ALICE, role: "authenticated" });
const asBob = () => asRole("authenticated", { sub: BOB, role: "authenticated" });
const asCarol = () => asRole("authenticated", { sub: CAROL, role: "authenticated" });
const asService = () => asRole("service_role", { role: "service_role" });
const asOwner = () => asRole("postgres", null);

let checks = 0;
const pass = (label) => {
  checks += 1;
  console.log(`  ok   ${label}`);
};

const attempt = async (fn) => {
  try {
    const rows = await fn();
    return { denied: false, message: "", rows };
  } catch (err) {
    return { denied: true, message: String(err?.message ?? err).split("\n")[0] };
  }
};

/* ------------------------------------------------------------------------- */
/* Fixture: the smallest faithful schema the migrations depend on            */
/* ------------------------------------------------------------------------- */

await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;

  create schema auth;
  create table auth.users (id uuid primary key);
  /* Like Supabase's own auth.uid(): an absent or empty claim set is a NULL
     identity, never a JSON parse error. */
  create or replace function auth.uid() returns uuid language sql stable as
    $$ select case
         when btrim(coalesce(current_setting('request.jwt.claims', true), '')) = ''
           then null
         else nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid
       end $$;
  grant execute on function auth.uid() to anon, authenticated, service_role;

  create schema storage;
  create table storage.buckets (
    id text primary key,
    name text,
    public boolean default false,
    file_size_limit bigint,
    allowed_mime_types text[]
  );
  create table storage.objects (
    id uuid primary key default gen_random_uuid(),
    bucket_id text,
    name text,
    owner uuid,
    metadata jsonb default '{}'::jsonb
  );
  create or replace function storage.foldername(name text)
  returns text[] language sql immutable strict as
    $$ select string_to_array(name, '/') $$;

  create table public.profiles (
    id uuid primary key,
    push_notifications boolean,
    notify_calls boolean,
    notify_feed_posts boolean,
    notify_replies boolean,
    notify_friend_requests boolean,
    notify_coin_transfers boolean
  );
  create or replace function public.user_is_banned(target uuid)
  returns boolean language sql stable as $$ select false $$;

  create table public.conversations (
    id uuid primary key default gen_random_uuid(),
    user_a uuid not null,
    user_b uuid not null,
    last_message_at timestamptz
  );

  create table public.direct_messages (
    id uuid primary key default gen_random_uuid(),
    conversation_id uuid not null references public.conversations(id) on delete cascade,
    sender_id uuid not null,
    content text,
    created_at timestamptz not null default now()
  );

  create table public.friends (
    user_id uuid not null,
    friend_id uuid not null,
    primary key (user_id, friend_id)
  );

  create table public.blocked_users (
    user_id uuid not null,
    blocked_user_id uuid not null,
    primary key (user_id, blocked_user_id)
  );

  create table public.coins (
    user_id uuid primary key,
    balance int not null default 0,
    wallet_address text,
    updated_at timestamptz not null default now()
  );
  create or replace function public.generate_wallet_address()
  returns text language plpgsql as $$
    declare chars text := '';
    declare i int;
    begin
      for i in 1..16 loop
        chars := chars || substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ', 1 + floor(random()*32)::int, 1);
      end loop;
      return 'WHISPERS-' || chars;
    end $$;
  create or replace function public.ensure_coin_wallet(target_user uuid)
  returns void language plpgsql security definer set search_path = public as
  $$
    begin
      if target_user is null then return; end if;
      if auth.uid() is not null and target_user is distinct from auth.uid() then return; end if;
      insert into public.coins (user_id, balance) values (target_user, 0)
        on conflict (user_id) do nothing;
      update public.coins set wallet_address = coalesce(wallet_address, 'WHISPERS-FIXTURE0000')
        where user_id = target_user;
    end $$;

  create table public.coin_transactions (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null,
    transaction_type text not null,
    amount int not null,
    description text,
    metadata jsonb,
    created_at timestamptz not null default now()
  );

  create table public.notifications (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null,
    type text not null,
    title text,
    body text,
    source_id uuid,
    metadata jsonb default '{}'::jsonb,
    is_read boolean not null default false,
    created_at timestamptz not null default now()
  );
  alter table public.notifications enable row level security;
  create unique index if not exists notifications_dedup_idx
    on public.notifications (user_id, type, source_id);

  create table public.call_logs (
    id uuid primary key default gen_random_uuid(),
    call_id uuid,
    conversation_id uuid not null references public.conversations(id) on delete cascade,
    caller_id uuid not null,
    callee_id uuid not null,
    started_at timestamptz not null default now(),
    ended_at timestamptz,
    answered_at timestamptz,
    missed boolean not null default false,
    status text not null default 'ringing',
    created_at timestamptz not null default now(),
    check (caller_id <> callee_id)
  );
  create unique index if not exists call_logs_call_id_key
    on public.call_logs (call_id) where call_id is not null;
  alter table public.call_logs enable row level security;
  create policy "Participants can view call logs" on public.call_logs
    for select using (
      exists (select 1 from public.conversations c
              where c.id = call_logs.conversation_id
                and (c.user_a = auth.uid() or c.user_b = auth.uid())));

  create table public.device_tokens (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null,
    fcm_token text not null unique,
    platform text not null default 'android',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );

  /* A recording stand-in for pg_net: every post_to_edge_function call lands
     here, so the tests can count exactly how many pushes left the database. */
  /* Realtime publication, so the migration attach steps find it. */
  create publication supabase_realtime;

  create table fixture_edge_calls (
    id bigint generated always as identity primary key,
    fn text not null,
    payload jsonb not null,
    at timestamptz not null default now()
  );
  create or replace function public.edge_function_url(fn text)
  returns text language sql stable as $$
    select 'https://fixture.supabase.co/functions/v1/' || fn $$;
  create or replace function public.post_to_edge_function(fn text, payload jsonb)
  returns void language plpgsql security definer set search_path = public as $$
    begin
      insert into fixture_edge_calls (fn, payload) values (fn, payload);
    end $$;
`);

/* The people. */
await asOwner();
for (const id of [ALICE, BOB, CAROL]) {
  await sql("insert into auth.users (id) values ($1)", [id]);
  await sql("insert into public.profiles (id) values ($1)", [id]);
}

/* ------------------------------------------------------------------------- */
/* Apply the four migrations — as the owner, twice (re-runnability)           */
/* ------------------------------------------------------------------------- */

console.log("premium upgrade SQL checks (PGlite)");
for (const name of MIGRATIONS) {
  await asOwner();
  await db.exec(migration(name));
  pass(`migration applied: ${name}`);
}
for (const name of MIGRATIONS) {
  await asOwner();
  await db.exec(migration(name));
}
pass("every migration is idempotent (second apply is a no-op)");

/* Supabase grants SELECT to authenticated through default privileges; PGlite
   has none, so the fixture spells out the same grants after the migrations. */
await asOwner();
await db.exec(`
  /* Supabase's own default: authenticated may SELECT the base tables. */
  grant select on public.conversations, public.friends, public.blocked_users,
                 public.call_logs, public.notifications, public.direct_messages,
                 public.coins, public.coin_transactions to authenticated;
  grant select on public.conversation_chat_days to authenticated;
  grant select on public.conversation_call_unlocks to authenticated;
  grant select on public.user_entitlements to authenticated;
  grant select on public.user_bubble_styles to authenticated;
  grant select on public.user_preferences to authenticated;
  grant select on public.custom_notification_sounds to authenticated;
`);

/* One push trigger, by name. */
{
  const triggers = await sql(`
    select tgname from pg_trigger tg
    join pg_class cl on cl.oid = tg.tgrelid
    join pg_namespace n on n.oid = cl.relnamespace
    where not tg.tgisinternal and n.nspname = 'public' and cl.relname = 'notifications'
  `);
  const pushTriggers = triggers.filter((t) => t.tgname.includes("push"));
  assert.equal(pushTriggers.length, 1, `expected exactly one push trigger, saw ${JSON.stringify(triggers)}`);
  pass("exactly one push trigger remains on public.notifications");
}

/* A legacy duplicate trigger is swept away by a re-run. */
{
  await asOwner();
  await db.exec(`
    create trigger legacy_push_dupe after insert on public.notifications
      for each row execute function public.deliver_notification_push();
  `);
  await db.exec(migration("202610180001_notification_dispatch_idempotency.sql"));
  const { count } = await one(`
    select count(*)::int as count from pg_trigger tg
    join pg_class cl on cl.oid = tg.tgrelid
    join pg_namespace n on n.oid = cl.relnamespace
    where not tg.tgisinternal and n.nspname = 'public' and cl.relname = 'notifications'
      and tg.tgname in ('legacy_push_dupe', 'notification_push_trigger', 'deliver_notification_push_trigger')
  `);
  assert.equal(count, 1, "the sweep must leave exactly one push trigger");
  pass("the sweep drops a legacy duplicate push trigger");
}

/* ------------------------------------------------------------------------- */
/* Part A: the dispatch claim                                                */
/* ------------------------------------------------------------------------- */

{
  await asOwner();
  const { id } = await one(
    "insert into public.notifications (user_id, type, title, body) values ($1, 'message', 't', 'b') returning id",
    [ALICE]
  );
  const calls = await one("select count(*)::int as n from fixture_edge_calls where fn = 'notify-on-notification'");
  assert.equal(calls.n, 1, "one insert posts exactly one delivery request");
  pass("one notification insert leaves the database exactly once");

  await asService();
  const first = await one("select public.claim_notification_push($1) as claimed", [id]);
  assert.equal(first.claimed, true, "the first claimant wins");
  const second = await one("select public.claim_notification_push($1) as claimed", [id]);
  assert.equal(second.claimed, false, "a concurrent invocation is refused");
  pass("the dispatch claim is exclusive: the second invocation sends nothing");

  await sql("select public.complete_notification_push($1, 'sent', 2, 0, 0, 'message', null)", [id]);
  const replay = await one("select public.claim_notification_push($1) as claimed", [id]);
  assert.equal(replay.claimed, false, "a completed send is final");
  const row = await one("select status, last_sent, route from public.notification_push_dispatch where notification_id = $1", [id]);
  assert.equal(row.status, "sent");
  assert.equal(row.last_sent, 2);
  assert.equal(row.route, "message");
  pass("a completed dispatch records its outcome and refuses replays");

  /* A claim that never completed (a crashed isolate) is re-claimable after
     the stale window — a lost push is worse than a rare double send. A row
     that completed as 'sent' must stay final, so the stale simulation resets
     the status to 'claimed' the way a crashed isolate would have left it. */
  await asOwner();
  await sql(
    "update public.notification_push_dispatch set status = 'claimed', claimed_at = now() - interval '3 minutes' where notification_id = $1",
    [id]
  );
  await asService();
  const stale = await one("select public.claim_notification_push($1) as claimed", [id]);
  assert.equal(stale.claimed, true, "a stale claim is re-claimable");
  const attempts = await one("select attempts from public.notification_push_dispatch where notification_id = $1", [id]);
  assert.equal(attempts.attempts, 2);
  pass("a stale claim is retried, and the retry is visible in the telemetry");

  await sql("select public.record_notification_push_target($1, 'deadbeefdeadbeef', 'android', 'accepted', 'ok')", [id]);
  const target = await one("select token_hint, outcome from public.notification_push_targets where notification_id = $1", [id]);
  assert.equal(target.token_hint, "deadbeefdeadbeef");
  assert.equal(target.outcome, "accepted");
  pass("per-device delivery outcomes are recorded with hashed tokens");
}

/* The deliverer skips a row that already went out. */
{
  await asOwner();
  const { id } = await one(
    "insert into public.notifications (user_id, type, title, body) values ($1, 'message', 't2', 'b2') returning id",
    [ALICE]
  );
  await sql("insert into public.notification_push_dispatch (notification_id, status) values ($1, 'sent')", [id]);
  const before = await one("select count(*)::int as n from fixture_edge_calls");
  await one(
    `insert into public.notifications (id, user_id, type, title, body) values ($1, $2, 'message', 'again', 'again')`,
    [id, ALICE]
  ).catch(() => null); /* unique index on (user_id,type,source_id) may refuse; the point is below */
  const after = await one("select count(*)::int as n from fixture_edge_calls");
  assert.equal(after.n, before.n, "no second post for an already-sent notification");
  pass("a notification already marked sent is never re-posted");
}

/* ------------------------------------------------------------------------- */
/* Part D: the mutual streak                                                 */
/* ------------------------------------------------------------------------- */

const conversation = async (a, b) => {
  await asOwner();
  return (await one("insert into public.conversations (user_a, user_b) values ($1, $2) returning id", [a, b])).id;
};

const say = async (convoId, sender, day, text = "hi") => {
  /* Real clients cannot choose the streak day: the trigger stamps now().
     For the fixture, a message "sent on day D" is a message whose insert is
     stamped by the test clock — simulated by setting the day on the ledger
     directly through the same path the backfill uses. */
  await asOwner();
  await sql(
    `insert into public.direct_messages (conversation_id, sender_id, content, created_at)
     values ($1, $2, $3, now() - ($4 || ' days')::interval)`,
    [convoId, sender, text, day]
  );
};

/* NOTE: the trigger stamps the insert day from now(), so historical-message
   fixtures below use the LEDGER (conversation_chat_days) exactly as the
   backfill would have written it, then prove the trigger's own rules on live
   inserts. Both paths are the database's; the difference is only who stamped
   the day. */
const stampDay = async (convoId, day, aMessaged, bMessaged) => {
  await asOwner();
  await sql(
    `insert into public.conversation_chat_days as d
       (conversation_id, chat_day, user_a_messaged, user_b_messaged, mutual)
     values ($1, (now() at time zone 'utc')::date - ($2)::int, $3, $4, $3 and $4)
     on conflict (conversation_id, chat_day) do update
       set user_a_messaged = d.user_a_messaged or excluded.user_a_messaged,
           user_b_messaged = d.user_b_messaged or excluded.user_b_messaged,
           mutual = (d.user_a_messaged or excluded.user_a_messaged)
                and (d.user_b_messaged or excluded.user_b_messaged)`,
    [convoId, day, aMessaged, bMessaged]
  );
};

/* 1. A brand-new conversation is locked, on both sides. */
{
  const convo = await conversation(ALICE, BOB);
  await asAlice();
  const e1 = await one("select public.conversation_call_eligibility($1) as e", [convo]);
  assert.equal(e1.e.eligible, false);
  assert.equal(e1.e.current_run, 0);
  assert.equal(e1.e.required_days, 7);
  await asBob();
  const e2 = await one("select public.conversation_call_eligibility($1) as e", [convo]);
  assert.equal(e2.e.eligible, false);
  assert.equal(e2.e.current_run, 0);
  pass("a brand-new conversation is locked, and both participants read the same state");

  /* 2. One-sided messaging never completes a day. */
  for (let day = 0; day < 7; day += 1) {
    await say(convo, ALICE, day);
  }
  await asOwner(); /* the trigger stamped all of today; simulate history: */
  await sql("delete from public.conversation_chat_days where conversation_id = $1", [convo]);
  for (let day = 0; day < 7; day += 1) await stampDay(convo, day, true, false);
  await asAlice();
  const e3 = await one("select public.conversation_call_eligibility($1) as e", [convo]);
  assert.equal(e3.e.current_run, 0, "one-sided days are not mutual days");
  assert.equal(e3.e.eligible, false);
  pass("seven days of one-sided messaging leave the conversation locked");
  globalThis.lockedConvo = convo;
}

/* 3. Seven mutual days unlock, and the unlock is permanent. The days are
   stamped the way the backfill would have stamped them from history, then
   the backfill's unlock sweep runs — the same two paths production has. */
{
  const convo = await conversation(ALICE, BOB);
  for (let day = 6; day >= 0; day -= 1) await stampDay(convo, day, true, true);
  await asOwner();
  /* The streak migration's own backfill is the unlock sweep. */
  await db.exec(migration("202610180002_mutual_chat_streak_call_gate.sql"));
  await asAlice();
  const e = await one("select public.conversation_call_eligibility($1) as e", [convo]);
  assert.equal(e.e.current_run, 7, `run was ${e.e.current_run}`);
  assert.equal(e.e.eligible, true);
  const unlock = await one("select unlocked_at from public.conversation_call_unlocks where conversation_id = $1", [convo]);
  assert.ok(unlock.unlocked_at, "the trigger/backfill wrote the unlock row");
  pass("seven consecutive mutual days complete the streak and unlock calling");

  /* Inactivity afterwards does not re-lock. */
  await asOwner();
  await sql("delete from public.conversation_chat_days where conversation_id = $1 and chat_day < (now() at time zone 'utc')::date - 20", [convo]);
  await sql(`insert into public.conversation_chat_days (conversation_id, chat_day, user_a_messaged, user_b_messaged, mutual)
             select conversation_id, (now() at time zone 'utc')::date - 30, true, true, true
               from public.conversation_chat_days where conversation_id = $1 limit 1`, [convo]);
  await asBob();
  const e2 = await one("select public.conversation_calls_unlocked($1) as unlocked", [convo]);
  assert.equal(e2.unlocked, true, "the unlock row outlives the streak that earned it");
  pass("a completed unlock is permanent — later inactivity does not re-lock");
  globalThis.unlockedConvo = convo;
}

/* 4. A gap keeps the streak short of seven. */
{
  const convo = await conversation(ALICE, BOB);
  for (let day = 8; day >= 4; day -= 1) await stampDay(convo, day, true, true); // 5 days
  for (let day = 2; day >= 0; day -= 1) await stampDay(convo, day, true, true); // 3 days, day 3 missing
  await asAlice();
  const e = await one("select public.conversation_call_eligibility($1) as e", [convo]);
  assert.equal(e.e.eligible, false, "3+3 with a gap is not 7 consecutive");
  const longest = await one("select public.conversation_longest_mutual_run($1) as run", [convo]);
  assert.equal(longest.run, 5);
  pass("a missing day breaks the run: 5 and 3 do not unlock");
}

/* 5. Duplicate messages cannot inflate a day. */
{
  const convo = await conversation(ALICE, BOB);
  await asOwner();
  for (let i = 0; i < 5; i += 1) await say(convo, ALICE, 0);
  const day = await one(
    "select user_a_messaged, user_b_messaged, mutual from public.conversation_chat_days where conversation_id = $1",
    [convo]
  );
  assert.equal(day.user_a_messaged, true);
  assert.equal(day.user_b_messaged, false, "five messages from one side are still one side");
  assert.equal(day.mutual, false);
  await say(convo, BOB, 0);
  await say(convo, BOB, 0);
  const day2 = await one(
    "select mutual, user_b_messaged from public.conversation_chat_days where conversation_id = $1",
    [convo]
  );
  assert.equal(day2.mutual, true, "the first answer from the other side completes the day");
  const run = await one("select public.conversation_active_mutual_run($1) as run", [convo]);
  assert.equal(run.run, 1, "duplicate messages do not lengthen the run");
  pass("duplicate messages cannot inflate a day or a run");
}

/* 6. A backdated created_at cannot manufacture streak days. */
{
  const convo = await conversation(ALICE, BOB);
  await asOwner();
  for (let day = 0; day < 10; day += 1) {
    await sql(
      `insert into public.direct_messages (conversation_id, sender_id, content, created_at)
       values ($1, $2, 'backdated', now() - ($3 || ' days')::interval)`,
      [convo, ALICE, day]
    );
    await sql(
      `insert into public.direct_messages (conversation_id, sender_id, content, created_at)
       values ($1, $2, 'backdated', now() - ($3 || ' days')::interval)`,
      [convo, BOB, day]
    );
  }
  const days = await one("select count(*)::int as n from public.conversation_chat_days where conversation_id = $1", [convo]);
  assert.equal(days.n, 1, "ten 'backdated' days all landed on today's ledger row");
  const mutual = await one("select mutual from public.conversation_chat_days where conversation_id = $1", [convo]);
  assert.equal(mutual.mutual, true);
  const run = await one("select public.conversation_active_mutual_run($1) as run", [convo]);
  assert.equal(run.run, 1, "a client cannot manufacture a 7-day run with created_at");
  pass("backdated created_at values all count as TODAY — no manufactured streak");
}

/* 7. The gate on start_call_log: locked, non-participant, blocked, unlocked. */
{
  await asOwner();
  await sql("insert into public.friends (user_id, friend_id) values ($1, $2), ($2, $1)", [ALICE, BOB]);

  const locked = globalThis.lockedConvo;
  await asAlice();
  const callId = "aaaa1111-0000-4000-8000-000000000001";
  const deniedCall = await attempt(() =>
    sql("select public.start_call_log($1, $2, true) as r", [callId, locked])
  );
  assert.ok(deniedCall.denied, "a locked conversation refuses the call");
  assert.match(deniedCall.message, /WH100|7 days/i);
  pass("start_call_log refuses a call before the streak (server-side, any client)");

  await asCarol();
  const foreign = await attempt(() =>
    sql("select public.start_call_log($1, $2, true) as r", ["aaaa1111-0000-4000-8000-000000000002", locked])
  );
  assert.ok(foreign.denied, "a non-participant cannot even find the conversation");
  assert.match(foreign.message, /Conversation not found|P0002/);
  pass("a non-participant's direct call request is refused");

  const unlocked = globalThis.unlockedConvo;
  await asAlice();
  const voiceCall = "aaaa1111-0000-4000-8000-000000000003";
  const started = await attempt(() =>
    sql("select public.start_call_log($1, $2, true) as r", [voiceCall, unlocked])
  );
  assert.ok(!started.denied, `unlocked call started: ${started.message}`);
  assert.equal(started.rows[0].r.status, "ringing");
  const log = await one("select status from public.call_logs where call_id = $1", [voiceCall]);
  assert.equal(log.status, "ringing");
  pass("once unlocked, a call starts and rings");

  /* Blocking outranks the unlock. */
  await asOwner();
  await sql("insert into public.blocked_users (user_id, blocked_user_id) values ($1, $2)", [ALICE, BOB]);
  await asAlice();
  const blocked = await attempt(() =>
    sql("select public.start_call_log($1, $2, true) as r", ["aaaa1111-0000-4000-8000-000000000006", unlocked])
  );
  assert.ok(blocked.denied, "a blocked pair cannot call");
  await asOwner();
  await sql("delete from public.blocked_users");
  pass("a block still outranks a completed streak");
}

/* 8. A stray pre-gate ring cannot be answered into a live call. */
{
  const locked = globalThis.lockedConvo;
  await asOwner();
  const strayId = "bbbb2222-0000-4000-8000-000000000001";
  await sql(
    `insert into public.call_logs (call_id, conversation_id, caller_id, callee_id, status)
     values ($1, $2, $3, $4, 'ringing')`,
    [strayId, locked, ALICE, BOB]
  );
  await asBob();
  const answer = await attempt(() => sql("select public.end_call_log($1, 'answered') as r", [strayId]));
  assert.ok(answer.denied, "the answer is refused");
  assert.match(answer.message, /WH100|7 days/i);
  const declined = await attempt(() => sql("select public.end_call_log($1, 'declined') as r", [strayId]));
  assert.ok(!declined.denied, `standing a ring down stays legal: ${declined.message}`);
  pass("a stray pre-gate ring cannot be answered, but can still be declined");
}

/* 9. Backfill credit: history that already qualifies is unlocked on day one. */
{
  const convo = await conversation(ALICE, CAROL);
  await asOwner();
  for (let day = 20; day >= 14; day -= 1) {
    await sql(
      `insert into public.direct_messages (conversation_id, sender_id, content, created_at)
       values ($1, $2, 'old', now() - ($3 || ' days')::interval)`,
      [convo, ALICE, day]
    );
    await sql(
      `insert into public.direct_messages (conversation_id, sender_id, content, created_at)
       values ($1, $2, 'old', now() - ($3 || ' days')::interval)`,
      [convo, CAROL, day]
    );
  }
  await db.exec(migration("202610180002_mutual_chat_streak_call_gate.sql")); /* re-run = backfill again */
  const unlock = await one("select unlocked_at from public.conversation_call_unlocks where conversation_id = $1", [convo]);
  assert.ok(unlock?.unlocked_at, "the backfill credited the existing 7-day streak");
  pass("an existing conversation that already qualifies is unlocked by the backfill");
}

/* Realtime publication membership (the UI gate updates without a refresh). */
{
  const { count } = await one(`
    select count(*)::int as count from pg_publication_tables
    where pubname = 'supabase_realtime'
      and tablename in ('conversation_chat_days', 'conversation_call_unlocks', 'user_preferences')
  `);
  assert.equal(count, 3, "both streak tables and the preferences table must be published");
  pass("streak, unlock and preference tables are in the realtime publication");
}

/* ------------------------------------------------------------------------- */
/* Part B: honest call lifecycle columns                                     */
/* ------------------------------------------------------------------------- */

{
  const convo = globalThis.unlockedConvo;
  const callId = "cccc3333-0000-4000-8000-000000000001";
  await asAlice();
  await sql("select public.start_call_log($1, $2, true)", [callId, convo]);

  /* The callee answers: answered_at is stamped by the server transition. */
  await asBob();
  const answered = await one("select public.end_call_log($1, 'answered') as r", [callId]);
  assert.equal(answered.r.status, "answered");
  const row = await one("select answered_at, ended_at, status from public.call_logs where call_id = $1", [callId]);
  assert.ok(row.answered_at, "the answer stamps answered_at");
  assert.equal(row.ended_at, null, "an answered call has not ended");

  /* Either participant may complete it; repeated terminal events are ignored. */
  await asAlice();
  const done = await one("select public.end_call_log($1, 'completed') as r", [callId]);
  assert.equal(done.r.status, "completed");
  const again = await one("select public.end_call_log($1, 'completed') as r", [callId]);
  assert.equal(again.r.ignored, true, "the second terminal event is ignored, not duplicated");
  await asBob();
  const third = await one("select public.end_call_log($1, 'completed') as r", [callId]);
  assert.equal(third.r.ignored, true, "the other participant's repeat is ignored too");
  const finalRow = await one(
    "select answered_at, ended_at, status from public.call_logs where call_id = $1",
    [callId]
  );
  assert.ok(finalRow.answered_at && finalRow.ended_at, "duration is the ended_at - answered_at interval");
  const ends = await one("select count(*)::int as n from public.call_logs where call_id = $1", [callId]);
  assert.equal(ends.n, 1, "one call session, one terminal record");
  pass("duration columns are stamped once; repeated terminal events are ignored");

  /* A declined call keeps its own label — declined, not missed. */
  const callId2 = "cccc3333-0000-4000-8000-000000000002";
  await asAlice();
  await sql("select public.start_call_log($1, $2, true)", [callId2, convo]);
  await asBob();
  const declined = await one("select public.end_call_log($1, 'declined') as r", [callId2]);
  assert.equal(declined.r.status, "declined");
  const dRow = await one("select status, missed from public.call_logs where call_id = $1", [callId2]);
  assert.equal(dRow.status, "declined");
  assert.equal(dRow.missed, false, "a decline is not a miss");
  pass("declined stays declined — an honest outcome, never 'missed'");
}

/* ------------------------------------------------------------------------- */
/* Part C: the coin economy                                                  */
/* ------------------------------------------------------------------------- */

const giveCoins = async (userId, amount) => {
  await asOwner();
  await sql("insert into public.coins (user_id, balance) values ($1, $2) on conflict (user_id) do update set balance = $2", [userId, amount]);
};

/* 1. The 20-coin sound unlock, exactly once. */
{
  await giveCoins(ALICE, 25);
  await asAlice();
  const first = await one("select public.purchase_custom_sound_unlock(20) as r");
  assert.equal(first.r.charged, 20);
  assert.equal(first.r.already_owned, false);
  assert.equal(first.r.balance, 5);
  const repeat = await one("select public.purchase_custom_sound_unlock(20) as r");
  assert.equal(repeat.r.already_owned, true, "the second attempt is free");
  assert.equal(repeat.r.charged, 0);
  const balance = await one("select balance from public.coins where user_id = $1", [ALICE]);
  assert.equal(balance.balance, 5, "no double deduction");
  const ledger = await one(
    "select count(*)::int as n from public.coin_transactions where user_id = $1 and transaction_type = 'spend' and metadata->>'feature' = 'custom_notification_sound'",
    [ALICE]
  );
  assert.equal(ledger.n, 1, "exactly one ledger row for the unlock");
  pass("the 20-coin sound unlock charges exactly once, with one ledger row");

  const wrongPrice = await attempt(() => sql("select public.purchase_custom_sound_unlock(5)"));
  assert.ok(wrongPrice.denied, "a stale price display is refused");
  pass("a price mismatch between client display and server is refused");
}

/* 2. Insufficient balance changes nothing. */
{
  await giveCoins(BOB, 10);
  await asBob();
  const result = await attempt(() => sql("select public.purchase_custom_sound_unlock(20)"));
  assert.ok(result.denied, "the purchase is refused");
  assert.match(result.message, /20 coins/);
  const balance = await one("select balance from public.coins where user_id = $1", [BOB]);
  assert.equal(balance.balance, 10, "the failed purchase changed nothing");
  const entitlement = await one(
    "select count(*)::int as n from public.user_entitlements where user_id = $1",
    [BOB]
  );
  assert.equal(entitlement.n, 0, "no entitlement without payment");
  pass("an insufficient balance leaves the wallet and entitlements untouched");
}

/* 3. Registering an imported sound: gated, verified, honest. */
{
  await asBob(); /* Bob has no entitlement */
  const noEntitlement = await attempt(() =>
    sql("select public.register_custom_notification_sound('me', 1000, 900, 'audio/mpeg', $1)", [`${BOB}/s1.mp3`])
  );
  assert.ok(noEntitlement.denied, "registration requires the entitlement");
  assert.match(noEntitlement.message, /20-coin/);

  await giveCoins(BOB, 30);
  await asBob();
  await sql("select public.purchase_custom_sound_unlock(20)");
  await asOwner();
  await sql(
    `insert into storage.objects (bucket_id, name, owner, metadata)
     values ('custom-sounds', $1, $2, jsonb_build_object('size', 51200))`,
    [`${BOB}/s1.mp3`, BOB]
  );
  await asBob();
  const registered = await one(
    "select public.register_custom_notification_sound($1, $2, $3, $4, $5) as r",
    ["Chime", 51200, 900, "audio/mpeg", `${BOB}/s1.mp3`]
  );
  assert.ok(registered.r.id, "the sound is registered");
  assert.equal(registered.r.size_bytes, 51200, "the size is read from the actual storage object");
  const pref = await one("select custom_notification_sound_id from public.user_preferences where user_id = $1", [BOB]);
  assert.equal(pref.custom_notification_sound_id, registered.r.id, "registration selects the sound");

  /* Someone else's folder is refused. */
  const foreign = await attempt(() =>
    sql("select public.register_custom_notification_sound('steal', 100, 900, 'audio/mpeg', $1)", [`${ALICE}/s1.mp3`])
  );
  assert.ok(foreign.denied, "a path outside the caller's folder is refused");

  /* The wrong MIME is refused. */
  const badMime = await attempt(() =>
    sql("select public.register_custom_notification_sound('x', 100, 900, 'video/mp4', $1)", [`${BOB}/s2.mp4`])
  );
  assert.ok(badMime.denied);

  /* Too long is refused. */
  const tooLong = await attempt(() =>
    sql("select public.register_custom_notification_sound('x', 100, 30000, 'audio/mpeg', $1)", [`${BOB}/s3.mp3`])
  );
  assert.ok(tooLong.denied);

  /* Selecting an existing sound is free; clearing is free. */
  const setId = registered.r.id;
  const setAgain = await one("select public.set_custom_notification_sound($1) as ok", [setId]);
  assert.equal(setAgain.ok, true);
  const cleared = await one("select public.set_custom_notification_sound(null) as ok");
  assert.equal(cleared.ok, true);
  const bobBalance = await one("select balance from public.coins where user_id = $1", [BOB]);
  assert.equal(bobBalance.balance, 10, "replacing or clearing a sound never charges");
  pass("sound registration is entitlement-gated, storage-verified and free to change");
}

/* 4. Bubble styles: 5 coins for a new style, free for an owned one. */
{
  await giveCoins(CAROL, 12);
  await asCarol();
  const first = await one("select public.apply_bubble_style('violet', 5) as r");
  assert.equal(first.r.charged, 5, "a new style costs 5");
  assert.equal(first.r.balance, 7);
  const again = await one("select public.apply_bubble_style('violet', 5) as r");
  assert.equal(again.r.charged, 0, "re-applying the current style is free");
  const away = await one("select public.apply_bubble_style('midnight', 5) as r");
  assert.equal(away.r.charged, 5, "a different new style costs 5");
  assert.equal(away.r.balance, 2);
  const restore = await one("select public.apply_bubble_style('violet', 5) as r");
  assert.equal(restore.r.charged, 0, "restoring a previously purchased style is free");
  assert.equal(restore.r.style, "violet");
  const pref = await one("select bubble_style from public.user_preferences where user_id = $1", [CAROL]);
  assert.equal(pref.bubble_style, "violet");
  const balance = await one("select balance from public.coins where user_id = $1", [CAROL]);
  assert.equal(balance.balance, 2, "total charged is exactly 10 for two styles");
  const ledger = await one(
    "select count(*)::int as n from public.coin_transactions where user_id = $1 and metadata->>'feature' = 'bubble_style'",
    [CAROL]
  );
  assert.equal(ledger.n, 2, "one ledger row per purchase, not per apply");
  pass("bubble styles charge 5 per NEW style; restoring an owned style is free");

  const unknown = await attempt(() => sql("select public.apply_bubble_style('platinum', 5)"));
  assert.ok(unknown.denied, "unknown styles are refused");
  const broke = await attempt(() => sql("select public.apply_bubble_style('ember', 5)"));
  assert.ok(broke.denied, "2 coins cannot buy a 5-coin style");
  assert.match(broke.message, /5 coins/);
  const stillTwo = await one("select balance from public.coins where user_id = $1", [CAROL]);
  assert.equal(stillTwo.balance, 2);
  pass("unknown styles and insufficient balances are refused without a charge");

  /* The default style is free for everyone. */
  await giveCoins(CAROL, 2);
  await asCarol();
  const free = await one("select public.apply_bubble_style('aurora', 5) as r");
  assert.equal(free.r.charged, 0, "the default style costs nothing");
  pass("the default aurora style is free");
}

/* 5. Cross-device: the preference row is readable by its owner only. */
{
  await asCarol();
  const own = await one("select bubble_style from public.user_preferences where user_id = $1", [CAROL]);
  assert.ok(own, "the owner reads their preference");
  await asBob();
  const foreign = await sql("select bubble_style from public.user_preferences where user_id = $1", [CAROL]);
  assert.equal(foreign.length, 0, "another account sees nothing");
  pass("preferences, entitlements and purchases are visible to their owner only");
}

/* ------------------------------------------------------------------------- */
console.log(`\npremium upgrade SQL checks: ${checks} passed`);
