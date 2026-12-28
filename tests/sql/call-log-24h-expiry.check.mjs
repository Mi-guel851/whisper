/**
 * Call history obeys the 24-hour chat clock (202612270001_call_logs_24h_expiry.sql).
 *
 * The report that started this: "text messages disappear after 24 hrs but the
 * call logs don't". Messages were hidden by a restrictive RLS policy and
 * deleted by the sweep; `call_logs` was simply not in either, so a chat could
 * empty of messages while its call list survived forever.
 *
 * This loads the real pair of migrations into PGlite (the DM expiry first, then
 * the call-log expiry that extends it) and checks the four guarantees:
 *
 *   1. aged call rows are invisible to BOTH participants, fresh ones are not;
 *   2. either participant opting out keeps the call history (same rule as
 *      messages — no one's preference may silently destroy the shared record);
 *   3. the sweep physically deletes aged calls and leaves fresh/opted-out rows;
 *   4. the user-scoped lazy sweep (what the clients call on open) is bounded to
 *      the caller's own conversations.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scalar = async (sql, args = []) => {
  const row = (await db.query(sql, args)).rows[0];
  return row ? Object.values(row)[0] : undefined;
};
const as = async (role, n) => {
  await db.exec(`set role ${role}; select set_config('test.uid','${n ? id(n) : ""}',false);`);
};
const migration = (name) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage;
    create function auth.uid() returns uuid language sql stable security definer set search_path = '' as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    grant usage on schema auth,public,storage to authenticated,anon,service_role;

    create table public.profiles(id uuid primary key, chat_auto_delete_24h boolean not null default true);
    create table public.conversations(id uuid primary key, user_a uuid references profiles(id), user_b uuid references profiles(id));
    create table public.direct_messages(
      id uuid primary key default gen_random_uuid(),
      conversation_id uuid references conversations(id) on delete cascade,
      sender_id uuid,
      content text,
      created_at timestamptz not null default clock_timestamp(),
      read_at timestamptz,
      image_path text,
      audio_path text,
      media_url text
    );
    create table public.call_logs(
      id uuid primary key default gen_random_uuid(),
      conversation_id uuid not null references public.conversations(id) on delete cascade,
      caller_id uuid not null references public.profiles(id) on delete cascade,
      callee_id uuid not null references public.profiles(id) on delete cascade,
      started_at timestamptz not null default now(),
      ended_at timestamptz,
      missed boolean not null default false,
      created_at timestamptz not null default now(),
      status text default 'ended',
      call_type text default 'voice'
    );
    create index call_logs_conversation_idx on public.call_logs (conversation_id, started_at desc);

    grant select on public.conversations to authenticated;
    alter table public.direct_messages enable row level security;
    alter table public.call_logs enable row level security;
    grant select, update on public.direct_messages to authenticated;
    grant select on public.call_logs to authenticated;
    grant select, insert, update on public.profiles to authenticated;
    create policy "Members read their thread" on public.direct_messages for select
      using (exists (select 1 from public.conversations c where c.id = conversation_id and auth.uid() in (c.user_a, c.user_b)));
    -- The pre-existing membership policy on call_logs (from 202609090004).
    create policy "Participants can view call logs" on public.call_logs for select
      using (exists (select 1 from public.conversations c where c.id = call_logs.conversation_id and (c.user_a = auth.uid() or c.user_b = auth.uid())));

    create table storage.objects(id uuid default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
    create table public.cloudinary_deletion_queue(url text primary key, queued_at timestamptz not null default now());
    alter table public.cloudinary_deletion_queue enable row level security;
    create table public.notifications(id uuid primary key default gen_random_uuid(), user_id uuid, type text, source_id uuid);
    create table public.pinned_messages(id uuid primary key default gen_random_uuid(), message_id uuid references public.direct_messages(id) on delete cascade);
    create table public.message_reactions(message_id uuid references public.direct_messages(id) on delete cascade, user_id uuid, emoji text, primary key(message_id, user_id));

    insert into public.profiles(id,chat_auto_delete_24h) values
      ('${id(1)}',true),('${id(2)}',true),('${id(3)}',true),('${id(4)}',false);
    /* 10: both on the clock. 11: user 2 opted out. 12: user 4 opted out. 13: fresh. */
    insert into public.conversations(id,user_a,user_b) values
      ('${id(10)}','${id(1)}','${id(2)}'),
      ('${id(11)}','${id(1)}','${id(4)}'),
      ('${id(12)}','${id(3)}','${id(4)}'),
      ('${id(13)}','${id(1)}','${id(3)}');

    insert into public.call_logs(id,conversation_id,caller_id,callee_id,started_at,status) values
      ('${id(40)}','${id(10)}','${id(1)}','${id(2)}','2026-12-24 09:00:00+00','ended'),
      ('${id(41)}','${id(11)}','${id(1)}','${id(4)}','2026-12-24 09:00:00+00','ended'),
      ('${id(42)}','${id(12)}','${id(3)}','${id(4)}','2026-12-24 09:00:00+00','missed'),
      ('${id(43)}','${id(13)}','${id(1)}','${id(3)}',clock_timestamp(),'ended');

    /* A chat whose ONLY activity was a call: the sweep must still reach it. */
    insert into public.call_logs(id,conversation_id,caller_id,callee_id,started_at,status) values
      ('${id(44)}','${id(10)}','${id(2)}','${id(1)}','2026-12-23 21:00:00+00','missed');
    grant all on all tables in schema public,storage to service_role;
  `);

  // The two real migrations, in the order a fresh project applies them.
  await db.exec(migration("202612240001_dm_24h_expiry.sql"));
  await db.exec(migration("202612270001_call_logs_24h_expiry.sql"));

  // 1. Both participants stop seeing the aged call card; fresh calls stay.
  for (const user of [1, 2]) {
    await as("authenticated", user);
    const visible = (await db.query("select id from public.call_logs order by started_at")).rows.map((row) => row.id);
    assert.ok(!visible.includes(id(40)), `user ${user} cannot read the expired call`);
    assert.ok(!visible.includes(id(44)), `user ${user} cannot read the older missed call`);
  }
  // Conversation 13 (users 1 and 3) is fresh, so its call is still there for both.
  for (const user of [1, 3]) {
    await as("authenticated", user);
    assert.equal(
      (await db.query("select id from public.call_logs where id=$1", [id(43)])).rows.length,
      1,
      `user ${user} keeps the fresh call`
    );
  }
  // A non-participant still sees nothing at all (membership is unchanged).
  await as("authenticated", 4);
  assert.equal((await db.query("select id from public.call_logs where id=$1", [id(40)])).rows.length, 0);

  // 2. Either side opting out keeps the shared call history, exactly as it
  //    keeps the messages.
  for (const [user, call] of [[1, 41], [4, 41], [3, 42], [4, 42]]) {
    await as("authenticated", user);
    assert.equal(
      (await db.query("select id from public.call_logs where id=$1", [id(call)])).rows.length,
      1,
      `user ${user} keeps call ${call} on an opted-out conversation`
    );
  }

  // 3. The lazy sweep is scoped: user 3's call in conversation 13 is fresh, and
  //    conversation 10 does not involve user 3 at all.
  await as("authenticated", 3);
  assert.equal(await scalar("select sweep_my_expired_direct_messages() as value"), 0, "nothing of user 3's is due");
  await as("service_role", 0);
  assert.equal(
    await scalar("select count(*)::int as value from public.call_logs where id=$1", [id(40)]),
    1,
    "another pair's expired call is untouched by a user-scoped sweep"
  );

  // 4. The global sweep (service role / cron) removes aged calls and only those.
  await as("service_role", 0);
  const before = await scalar("select count(*)::int as value from public.call_logs");
  assert.equal(before, 5);
  const swept = await scalar("select sweep_expired_direct_messages() as value");
  assert.equal(swept, 2, "one expired message set plus two expired call cards are reported");
  assert.equal(await scalar("select count(*)::int as value from public.call_logs where id=$1", [id(40)]), 0, "expired call deleted");
  assert.equal(await scalar("select count(*)::int as value from public.call_logs where id=$1", [id(44)]), 0, "call-only chat expired too");
  assert.equal(await scalar("select count(*)::int as value from public.call_logs where id=$1", [id(41)]), 1, "opted-out call kept");
  assert.equal(await scalar("select count(*)::int as value from public.call_logs where id=$1", [id(42)]), 1, "other opted-out call kept");
  assert.equal(await scalar("select count(*)::int as value from public.call_logs where id=$1", [id(43)]), 1, "fresh call kept");
  assert.equal(await scalar("select sweep_expired_direct_messages() as value"), 0, "idempotent");

  // A conversation that comes back onto the clock expires its calls too.
  await as("authenticated", 4);
  await db.query("update public.profiles set chat_auto_delete_24h=true where id=$1", [id(4)]);
  await as("service_role", 0);
  assert.equal(await scalar("select count(*)::int as value from public.call_logs where id=$1", [id(41)]), 1);
  assert.equal(await scalar("select sweep_expired_direct_messages() as value"), 2, "the re-armed chat's call and message go");
  assert.equal(await scalar("select count(*)::int as value from public.call_logs where id=$1", [id(41)]), 0);

  console.log("call-log-24h-expiry: ok");
} finally {
  await db.close();
}
