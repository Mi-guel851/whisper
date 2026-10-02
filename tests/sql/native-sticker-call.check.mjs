/**
 * EXECUTE THE TWO OCTOBER NATIVE MIGRATIONS AGAINST POSTGRES (PGlite).
 *
 * This stays out of the app dependency tree. Install PGlite locally with
 * `npm i --no-save --no-package-lock @electric-sql/pglite`, then run
 * `npm run test:sql`. A CI runner without PGlite reports a clear skip.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log("SKIP sql: native sticker/call migrations — install @electric-sql/pglite to run this check");
  process.exit(0);
}

const stickerMigration = readFileSync(
  new URL("../../supabase/migrations/202610020001_native_sticker_management.sql", import.meta.url),
  "utf8"
);
const callMigration = readFileSync(
  new URL("../../supabase/migrations/202610020002_log_busy_call_attempts.sql", import.meta.url),
  "utf8"
);
const pass = (label) => console.log(`  ok   ${label}`);

/* ------------------------------------------------------------------------- */
/* Sticker favorites, received-copy deduplication, and source deletion.       */
/* ------------------------------------------------------------------------- */
const stickers = new PGlite();
await stickers.exec(`
  create schema auth;
  create table auth.users (id uuid primary key);
  create table public.direct_messages (id uuid primary key);
  create table public.user_stickers (
    id uuid primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    name text not null,
    media_url text not null,
    mime_type text not null default 'image/png'
      check (mime_type in ('image/png', 'image/webp', 'image/gif')),
    is_animated boolean not null default false,
    width integer,
    height integer,
    created_at timestamptz not null default now()
  );
  insert into auth.users values ('11111111-1111-4111-8111-111111111111');
  insert into public.direct_messages values ('22222222-2222-4222-8222-222222222222');
`);
await stickers.exec(stickerMigration);
await stickers.exec(stickerMigration); // Safe to replay during a staged rollout.
pass("sticker migration applies twice");

await stickers.exec(`
  insert into public.user_stickers (id,user_id,name,media_url,mime_type,source_message_id)
  values (
    '33333333-3333-4333-8333-333333333333',
    '11111111-1111-4111-8111-111111111111',
    'Saved sticker',
    'https://res.cloudinary.com/w3a15ebq/image/upload/sticker.png',
    'image/jpeg',
    '22222222-2222-4222-8222-222222222222'
  );
`);
const savedSticker = await stickers.query("select is_favorite, source_message_id from public.user_stickers");
assert.equal(savedSticker.rows[0].is_favorite, false);
assert.equal(savedSticker.rows[0].source_message_id, "22222222-2222-4222-8222-222222222222");
pass("received JPEG sticker is valid, starts non-favorite, and references its source");

await assert.rejects(
  stickers.exec(`
    insert into public.user_stickers (id,user_id,name,media_url,mime_type,source_message_id)
    values (
      '44444444-4444-4444-8444-444444444444',
      '11111111-1111-4111-8111-111111111111',
      'Duplicate',
      'https://res.cloudinary.com/w3a15ebq/image/upload/sticker-two.png',
      'image/jpeg',
      '22222222-2222-4222-8222-222222222222'
    );
  `)
);
pass("one received message cannot be saved twice by the same user");

await stickers.exec("delete from public.direct_messages where id = '22222222-2222-4222-8222-222222222222'");
const orphaned = await stickers.query("select source_message_id from public.user_stickers");
assert.equal(orphaned.rows[0].source_message_id, null);
pass("deleting the source chat message preserves the copy and clears its dedupe key");
await stickers.close();

/* ------------------------------------------------------------------------- */
/* A real incoming call still rings; an already-live callee records a busy     */
/* attempt, and retrying the same call id returns that row without a second.   */
/* ------------------------------------------------------------------------- */
const calls = new PGlite();
await calls.exec(`
  create role anon;
  create role authenticated;
  create schema auth;
  create or replace function auth.uid() returns uuid
    language sql stable as $$ select current_setting('app.uid', true)::uuid $$;
  create table public.conversations (id uuid primary key, user_a uuid not null, user_b uuid not null);
  create table public.friends (user_id uuid not null, friend_id uuid not null);
  create table public.blocked_users (user_id uuid not null, blocked_user_id uuid not null);
  create table public.profiles (id uuid primary key, notify_calls boolean, push_notifications boolean);
  create table public.call_logs (
    id uuid primary key default gen_random_uuid(),
    call_id uuid,
    conversation_id uuid not null,
    caller_id uuid not null,
    callee_id uuid not null,
    status text not null,
    started_at timestamptz not null default now(),
    answered_at timestamptz,
    ended_at timestamptz,
    missed boolean not null default false
  );
  create unique index call_logs_call_id_uniq on public.call_logs(call_id) where call_id is not null;
  create table public.notifications (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null,
    type text not null,
    title text,
    body text,
    source_id uuid,
    metadata jsonb,
    is_read boolean not null default false
  );
  create or replace function public.user_is_banned(uuid) returns boolean
    language sql stable as $$ select false $$;
  insert into public.profiles(id, notify_calls) values
    ('11111111-1111-4111-8111-111111111111', true),
    ('22222222-2222-4222-8222-222222222222', true),
    ('33333333-3333-4333-8333-333333333333', true);
  insert into public.conversations values (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222'
  );
  insert into public.friends values (
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222'
  );
`);
await calls.exec(callMigration);
await calls.exec("set app.uid = '11111111-1111-4111-8111-111111111111'");

const ringing = await calls.query(`
  select public.start_call_log(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    false
  ) as result
`);
assert.equal(ringing.rows[0].result.status, "ringing");
assert.equal(ringing.rows[0].result.alerted, true);
const ringNotifications = await calls.query("select count(*)::int as n from public.notifications");
assert.equal(ringNotifications.rows[0].n, 1);
pass("a normal incoming call remains a ringing row with one call notification");

await calls.exec(`
  insert into public.call_logs (call_id, conversation_id, caller_id, callee_id, status)
  values (
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '22222222-2222-4222-8222-222222222222',
    '33333333-3333-4333-8333-333333333333',
    'answered'
  );
`);
const busy = await calls.query(`
  select public.start_call_log(
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    false
  ) as result
`);
assert.equal(busy.rows[0].result.status, "busy");
assert.equal(busy.rows[0].result.replayed, false);
const busyLog = await calls.query("select status from public.call_logs where call_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'");
assert.equal(busyLog.rows[0].status, "busy");
const busyNotifications = await calls.query("select count(*)::int as n from public.notifications");
assert.equal(busyNotifications.rows[0].n, 1, "a busy result must not ring the callee");
pass("a live call records busy without creating another ring notification");

const replay = await calls.query(`
  select public.start_call_log(
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    false
  ) as result
`);
assert.equal(replay.rows[0].result.status, "busy");
assert.equal(replay.rows[0].result.replayed, true);
const busyRows = await calls.query("select count(*)::int as n from public.call_logs where call_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'");
assert.equal(busyRows.rows[0].n, 1);
pass("retrying a busy attempt is idempotent and reports a replay truthfully");

await calls.close();
console.log("NATIVE STICKER + CALL SQL CHECK PASSED");
