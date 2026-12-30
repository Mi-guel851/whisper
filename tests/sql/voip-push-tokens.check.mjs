import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/* Behavioural check for 202612310003_voip_push_tokens.sql on a real
 * Postgres engine (PGlite, reduced schema): registration assigns to
 * auth.uid(), account switch moves the row, malformed tokens are refused,
 * revoke is own-only, re-apply is idempotent.
 * Run: node tests/sql/voip-push-tokens.check.mjs
 * (skips, like the other SQL checks, when @electric-sql/pglite is absent) */

let PGlite;
try { ({ PGlite } = await import("@electric-sql/pglite")); }
catch { console.log("SKIP sql: voip push tokens — install @electric-sql/pglite"); process.exit(0); }

const migration = readFileSync(
  new URL("../../supabase/migrations/202612310003_voip_push_tokens.sql", import.meta.url),
  "utf8",
);
const db = new PGlite();
const sql = async (query, args) => (await db.query(query, args)).rows;
const ok = (value, label) => { assert.ok(value, label); console.log(`  ok  ${label}`); };

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const TOKEN = "ab".repeat(32);

await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create schema auth;
  create table auth.users (id uuid primary key);
  insert into auth.users values ('${A}'), ('${B}');
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
`);
await db.exec(migration);
await db.exec(migration); // idempotent re-apply
ok(true, "migration applies twice");

const as = async (uid, query, args) => {
  await sql("select set_config('test.uid', $1, false)", [uid ?? ""]);
  return sql(query, args);
};

await as(A, "select public.register_voip_push_token($1, 'sandbox', 'com.whisper.app')", [TOKEN.toUpperCase()]);
let rows = await sql("select user_id, token, environment from public.voip_push_tokens");
ok(rows.length === 1 && rows[0].user_id === A && rows[0].token === TOKEN && rows[0].environment === "sandbox",
  "register assigns normalised token to caller");

await as(B, "select public.register_voip_push_token($1, 'bogus-env', 'not a bundle!')", [TOKEN]);
rows = await sql("select user_id, environment, bundle_id from public.voip_push_tokens");
ok(rows.length === 1 && rows[0].user_id === B && rows[0].environment === "production" && rows[0].bundle_id === "com.whisper.app",
  "account switch moves the row; bad env/bundle degrade to defaults");

await assert.rejects(as(B, "select public.register_voip_push_token('not-hex')"), /invalid voip token/);
ok(true, "malformed token refused");
await assert.rejects(as(null, "select public.register_voip_push_token($1)", [TOKEN]), /not authenticated/);
ok(true, "unauthenticated register refused");

await as(A, "select public.revoke_voip_push_token($1)", [TOKEN]);
rows = await sql("select count(*)::int as n from public.voip_push_tokens");
ok(rows[0].n === 1, "revoke by non-owner is a no-op");
await as(B, "select public.revoke_voip_push_token($1)", [TOKEN]);
rows = await sql("select count(*)::int as n from public.voip_push_tokens");
ok(rows[0].n === 0, "owner revoke deletes the row");

const policies = await sql(
  "select cmd from pg_policies where schemaname='public' and tablename='voip_push_tokens' order by cmd",
);
ok(JSON.stringify(policies.map((p) => p.cmd)) === JSON.stringify(["DELETE", "SELECT"]),
  "only own select/delete policies exist (no client insert/update)");

console.log("voip-push-tokens.check: all ok");
