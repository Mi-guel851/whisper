import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/* Behavioural check for 202612310004_generated_avatar_tuples.sql on a real
 * Postgres engine (PGlite, reduced schema): new profiles get unique v2
 * tuples, existing v1 rows are untouched, client-chosen tuples on insert
 * are replaced, tuples are immutable, the read RPC is bounded.
 * Run: node tests/sql/generated-avatar-tuples.check.mjs */

let PGlite;
try { ({ PGlite } = await import("@electric-sql/pglite")); }
catch { console.log("SKIP sql: generated avatar tuples — install @electric-sql/pglite"); process.exit(0); }

const migration = readFileSync(
  new URL("../../supabase/migrations/202612310004_generated_avatar_tuples.sql", import.meta.url),
  "utf8",
);
const db = new PGlite();
const sql = async (query, args) => (await db.query(query, args)).rows;
const ok = (value, label) => { assert.ok(value, label); console.log(`  ok  ${label}`); };
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create table public.profiles (id uuid primary key, anon_name text);
  insert into public.profiles values ('${uid(1)}', 'Legacy.One'), ('${uid(2)}', 'Legacy.Two');
`);
await db.exec(migration);
await db.exec(migration); // idempotent re-apply
ok(true, "migration applies twice");

let rows = await sql("select avatar_version, generated_avatar_seed from public.profiles order by id");
ok(rows.every((r) => r.avatar_version === 1 && r.generated_avatar_seed === null),
  "existing profiles stay v1, untouched");

for (let n = 3; n <= 202; n += 1) {
  await sql("insert into public.profiles (id) values ($1)", [uid(n)]);
}
rows = await sql(
  "select count(*)::int as total, count(distinct (generated_avatar_style, generated_avatar_seed))::int as distinct_tuples from public.profiles where avatar_version = 2",
);
ok(rows[0].total === 200 && rows[0].distinct_tuples === 200, "200 new profiles, 200 distinct tuples");
rows = await sql("select distinct generated_avatar_style as style from public.profiles where avatar_version = 2");
ok(rows.every((r) => ["adventurer", "lorelei", "notionists", "micah"].includes(r.style)),
  "v2 styles restricted to the large-option-space four");

/* A client-chosen tuple that is already taken must not be honoured as-is:
 * the unique index is the arbiter and the insert fails rather than
 * duplicating a face. (A free, valid tuple is kept for imports.) */
const taken = (await sql(
  "select generated_avatar_style as style, generated_avatar_seed as seed from public.profiles where avatar_version = 2 limit 1",
))[0];
await assert.rejects(
  sql("insert into public.profiles (id, avatar_version, generated_avatar_style, generated_avatar_seed) values ($1, 2, $2, $3)",
    [uid(999), taken.style, taken.seed]),
  /unique|duplicate/i,
);
ok(true, "duplicate tuple insert refused by unique index");

await sql("insert into public.profiles (id, avatar_version, generated_avatar_style, generated_avatar_seed) values ($1, 2, 'micah', 424242)", [uid(998)]);
rows = await sql("select generated_avatar_seed as seed from public.profiles where id = $1", [uid(998)]);
ok(Number(rows[0].seed) === 424242, "explicit free tuple kept (import path)");

/* Persona style is not a v2 style: supplied tuple is replaced by assignment. */
await sql("insert into public.profiles (id, avatar_version, generated_avatar_style, generated_avatar_seed) values ($1, 2, 'personas', 7)", [uid(997)]);
rows = await sql("select generated_avatar_style as style from public.profiles where id = $1", [uid(997)]);
ok(rows[0].style !== "personas", "invalid supplied tuple replaced with assigned tuple");

await assert.rejects(
  sql("update public.profiles set generated_avatar_seed = 1 where id = $1", [uid(998)]),
  /immutable/,
);
ok(true, "assigned tuple is immutable");

rows = await sql("select * from public.generated_avatars_for($1::uuid[])", [[uid(1), uid(3), uid(998)]]);
ok(rows.length === 3 && rows.find((r) => r.id === uid(1)).avatar_version === 1 &&
   rows.find((r) => r.id === uid(998)).style === "micah",
  "read RPC returns v1 and v2 rows");
rows = await sql("select count(*)::int as n from public.generated_avatars_for($1::uuid[])",
  [Array.from({ length: 500 }, (_, i) => uid(i + 3))]);
ok(rows[0].n <= 200, "read RPC bounded to 200 ids");

console.log("generated-avatar-tuples.check: all ok");
