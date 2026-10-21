import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log("SKIP sql: guest badges — install with npm i --no-save @electric-sql/pglite");
  process.exit(0);
}

const migration = readFileSync(new URL("../../supabase/migrations/202610210006_public_feed_guest_badges.sql", import.meta.url), "utf8");
const ids = Array.from({ length: 6 }, (_, index) => `00000000-0000-4000-8000-00000000000${index + 1}`);
const db = new PGlite();
try {
  await db.exec(`
    create role anon login;
    create role authenticated login;
    create role service_role login bypassrls;
    create table public.profiles (
      id uuid primary key, is_verified boolean not null,
      verification_expires_at timestamptz
    );
    create table public.public_feed_posts (
      id uuid primary key, author_id uuid not null,
      hidden boolean not null, expires_at timestamptz not null,
      image_path text
    );
    insert into public.profiles values
      ('${ids[0]}', true, now() + interval '1 day'),
      ('${ids[1]}', true, now() - interval '1 second'),
      ('${ids[2]}', true, now() + interval '1 day'),
      ('${ids[3]}', true, now() + interval '1 day'),
      ('${ids[4]}', false, now() + interval '1 day'),
      ('${ids[5]}', true, now() + interval '1 day');
    insert into public.public_feed_posts values
      ('11111111-1111-4111-8111-111111111111', '${ids[0]}', false, now() + interval '1 day', 'private-1'),
      ('22222222-2222-4222-8222-222222222222', '${ids[1]}', false, now() + interval '1 day', 'private-2'),
      ('33333333-3333-4333-8333-333333333333', '${ids[2]}', true, now() + interval '1 day', 'private-3'),
      ('44444444-4444-4444-8444-444444444444', '${ids[3]}', false, now() - interval '1 second', 'private-4'),
      ('55555555-5555-4555-8555-555555555555', '${ids[4]}', false, now() + interval '1 day', 'private-5');
    grant select (id,author_id,hidden,expires_at) on public.public_feed_posts to anon;
  `);
  await db.exec(migration);
  await db.exec(migration);
  await db.exec("set role anon");
  const answer = await db.query("select public.public_feed_verified_author_ids($1::uuid[]) as id", [ids]);
  assert.deepEqual(answer.rows.map((row) => row.id), [ids[0]],
    "guests see only current badges of authors with visible live feed posts");
  await assert.rejects(db.query("select is_verified from public.profiles"), /permission denied/i);
  await assert.rejects(db.query("select image_path from public.public_feed_posts"), /permission denied/i);
  await db.exec("reset role");
  console.log("guest feed badges: live/public-only, hides expired/hidden/private accounts, no profile or media access, re-runnable");
} finally {
  await db.close();
}
