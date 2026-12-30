import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/* Behavioural check for 202612300002_anon_identity_epoch2.sql against a
 * real Postgres engine (PGlite, reduced schema): epoch boundary minting,
 * Ghost fallback past epoch 2, tombstoning on delete/rename, reserved
 * candidates being skipped, existing rows untouched, idempotent re-apply.
 * The math (bijection over both full spans) is proven in
 * tests/anon-identity-epoch2.test.mjs; this file proves the SQL wiring.
 *
 * Run: node tests/sql/anon-identity-epoch2.check.mjs
 * (skips, like the other SQL checks, when @electric-sql/pglite is absent)
 */

let PGlite;
try { ({ PGlite } = await import("@electric-sql/pglite")); }
catch { console.log("SKIP sql: anon identity epoch2 — install @electric-sql/pglite"); process.exit(0); }

const read = (name) =>
  readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
const epoch1 = read("202608210001_unique_identities.sql");
const nameFunction = epoch1.slice(
  epoch1.indexOf("create or replace function public.whisper_anon_name_for(n bigint)"),
  epoch1.indexOf("comment on function public.whisper_anon_name_for(bigint)"),
);
const epoch2 = read("202612300002_anon_identity_epoch2.sql");

const db = new PGlite();
const sql = async (query, args) => (await db.query(query, args)).rows;
const ok = (value, label) => { assert.ok(value, label); console.log(`  ok  ${label}`); };
const nextName = async () => (await sql("select public.whisper_next_anon_name() as name"))[0].name;
const setSequence = (value) => sql("select setval('public.anon_name_serial', $1)", [value]);

/* Reduced pre-epoch-2 schema: the objects the migration's preflight names,
 * plus the remediation audit it seeds tombstones from. */
await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create table public.profiles (id uuid primary key, anon_name text);
  create sequence public.anon_name_serial as bigint start 1;
  create function public.whisper_anon_key(value text)
  returns text language sql immutable strict set search_path = ''
  as $$ select lower(btrim(value) collate "C") $$;
  create unique index profiles_anon_name_normalized_unique
    on public.profiles (public.whisper_anon_key(anon_name));
  create table public.anon_name_remediations (
    user_id uuid primary key, old_name text, new_name text not null,
    changed_at timestamptz not null default now()
  );
  -- Stand-in for the 202610210007 generator the migration replaces.
  create function public.whisper_next_anon_name() returns text
  language sql volatile as $$ select 'Ghost.0' $$;
`);
await db.exec(nameFunction);

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const D = "44444444-4444-4444-8444-444444444444";
/* An epoch-1 handle, a Ghost handle already issued past epoch 1, and a
 * remediation whose old name must be tombstoned by the seed. */
await sql("insert into public.profiles values ($1,'DarkWolf.4821'),($2,'Ghost.7560001')", [A, B]);
await sql(
  "insert into public.anon_name_remediations values ($1,'Retired.12345','DarkWolf.4821')",
  [A],
);

await db.exec(epoch2);
await db.exec(epoch2); // re-apply must be a no-op, not an error
ok(true, "migration applies and re-applies cleanly");

const untouched = await sql("select anon_name from public.profiles order by id");
assert.deepEqual(untouched.map((r) => r.anon_name), ["DarkWolf.4821", "Ghost.7560001"]);
ok(true, "existing epoch-1 and Ghost handles are not renamed");

const seeded = await sql("select anon_key from public.anon_name_reserved order by anon_key");
assert.deepEqual(seeded.map((r) => r.anon_key), ["retired.12345"]);
ok(true, "remediation old_name seeded into tombstones, live names excluded");

/* Epoch boundary: last epoch-1 value, first epoch-2 values. */
await setSequence(7_559_999);
assert.equal(await nextName(), "DarkWolf.1000"); // n = 7,560,000
assert.equal(await nextName(), "LunarOwl.20042"); // n = 7,560,001, first epoch-2 handle
assert.equal(await nextName(), "VoidWisp.30085"); // n = 7,560,002
ok(true, "boundary mints: epoch1 last, then five-digit epoch-2 handles");

/* A candidate occupied by a live profile is skipped by advancing. */
await sql("insert into public.profiles values ($1,'HollowNova.20523')", [C]); // epoch-2 name for n=80,000,000
await setSequence(79_999_999);
const skippedLive = await nextName();
assert.notEqual(skippedLive, "HollowNova.20523");
assert.match(skippedLive, /\.\d{5}$/);
ok(true, "live-occupied epoch-2 candidate skipped, next candidate minted");

/* Delete tombstones the handle; the generator then refuses to reissue it
 * even when the sequence is wound back onto its exact slot. */
await sql("delete from public.profiles where id = $1", [C]);
const tombstoned = await sql(
  "select anon_name from public.anon_name_reserved where anon_key = 'hollownova.20523'",
);
assert.equal(tombstoned.length, 1);
await setSequence(79_999_999);
const skippedReserved = await nextName();
assert.notEqual(skippedReserved, "HollowNova.20523");
ok(true, "deleted handle tombstoned and never reissued by the generator");

/* A privileged rename tombstones the old handle the same way. */
await sql("insert into public.profiles values ($1,'Manual.77777')", [D]);
await sql("update public.profiles set anon_name = 'Manual.88888' where id = $1", [D]);
assert.equal(
  (await sql("select 1 from public.anon_name_reserved where anon_key = 'manual.77777'")).length,
  1,
);
ok(true, "renamed-away handle tombstoned");

/* End of epoch 2 and the retained unbounded fallback. */
await setSequence(83_159_999);
assert.equal(await nextName(), "DarkWolf.10000"); // n = 83,160,000, last epoch-2 handle
assert.equal(await nextName(), "Ghost.83160001"); // n = 83,160,001
ok(true, "epoch-2 last handle, then Ghost.<n> fallback resumes");

/* The epoch-2 mapper refuses values outside its range. */
for (const n of [7_560_000, 83_160_001]) {
  let threw = false;
  try { await sql("select public.whisper_anon_name_epoch2_for($1)", [n]); }
  catch { threw = true; }
  assert.ok(threw, `epoch2_for(${n}) must raise`);
}
ok(true, "epoch-2 mapper raises outside 7560001..83160000");

/* Tombstones are operator-only. */
const grants = await sql(`
  select has_table_privilege('anon','public.anon_name_reserved','SELECT') as anon_read,
         has_table_privilege('authenticated','public.anon_name_reserved','SELECT') as auth_read,
         has_table_privilege('service_role','public.anon_name_reserved','SELECT') as service_read,
         has_function_privilege('authenticated','public.whisper_next_anon_name()','EXECUTE') as auth_mint
`);
assert.deepEqual(
  [grants[0].anon_read, grants[0].auth_read, grants[0].service_read, grants[0].auth_mint],
  [false, false, true, false],
);
ok(true, "tombstones and minting are not client-accessible");

console.log("anon-identity-epoch2 sql: all checks passed");
