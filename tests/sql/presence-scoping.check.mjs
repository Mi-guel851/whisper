import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/* Verification for 202612310002_presence_scoping.sql (already on main,
 * manual-apply outstanding) on a real Postgres engine (PGlite, reduced
 * schema): topic-owner parsing, the four policies exist with the right
 * shape, re-apply is idempotent, and the global whisper-presence topic is
 * untouched by the guards (current clients keep working post-apply).
 * Run: node tests/sql/presence-scoping.check.mjs */

let PGlite;
try { ({ PGlite } = await import("@electric-sql/pglite")); }
catch { console.log("SKIP sql: presence scoping — install @electric-sql/pglite"); process.exit(0); }

const migration = readFileSync(
  new URL("../../supabase/migrations/202612310002_presence_scoping.sql", import.meta.url),
  "utf8",
);
const db = new PGlite();
const sql = async (query, args) => (await db.query(query, args)).rows;
const ok = (value, label) => { assert.ok(value, label); console.log(`  ok  ${label}`); };
const A = "11111111-1111-4111-8111-111111111111";

await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as
    $$ select '${A}'::uuid $$;
  create schema realtime;
  create table realtime.messages (id bigint generated always as identity primary key, extension text);
  alter table realtime.messages enable row level security;
  create function realtime.topic() returns text language sql stable as
    $$ select current_setting('test.topic', true) $$;
  create table public.conversations (id uuid primary key, user_a uuid, user_b uuid);
  create table public.friends (user_id uuid, friend_id uuid);
`);
await db.exec(migration);
await db.exec(migration); // idempotent re-apply
ok(true, "migration applies twice");

let rows = await sql("select public.whisper_presence_topic_owner($1) as owner", [`presence:${A}`]);
ok(rows[0].owner === A, "owner parses from presence:<uuid>");
for (const bad of ["whisper-presence", "presence:not-a-uuid", "presence:", `presence:${A}:extra`, ""]) {
  rows = await sql("select public.whisper_presence_topic_owner($1) as owner", [bad]);
  ok(rows[0].owner === null, `owner null for ${JSON.stringify(bad)}`);
}

rows = await sql(
  "select policyname, cmd, permissive from pg_policies where schemaname='realtime' and tablename='messages' order by policyname",
);
const byName = Object.fromEntries(rows.map((r) => [r.policyname, r]));
ok(byName.whisper_presence_track_own?.cmd === "INSERT" && byName.whisper_presence_track_own?.permissive === "PERMISSIVE",
  "track-own insert policy present");
ok(byName.whisper_presence_read_peers?.cmd === "SELECT" && byName.whisper_presence_read_peers?.permissive === "PERMISSIVE",
  "read-peers select policy present");
ok(byName.whisper_presence_read_guard?.permissive === "RESTRICTIVE" &&
   byName.whisper_presence_write_guard?.permissive === "RESTRICTIVE",
  "restrictive read/write guards present");

/* The guards must not touch the global topic current clients use: their
 * USING/WITH CHECK expressions short-circuit on non-presence: topics. */
rows = await sql(
  "select qual, with_check from pg_policies where schemaname='realtime' and policyname like 'whisper_presence_%_guard'",
);
ok(rows.every((r) => (r.qual ?? r.with_check).includes("presence:%")),
  "guards scoped to presence:* topics only (global channel unaffected)");

console.log("presence-scoping.check: all ok");
