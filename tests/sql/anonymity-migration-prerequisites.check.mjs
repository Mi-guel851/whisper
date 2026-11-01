/** Reproduces the production apply failure for
 *  supabase/migrations/202610310005_global_anonymity_and_public_link_gate.sql
 *
 * PRODUCTION SYMPTOM
 * ------------------
 * Pasting 202310005 into the Supabase SQL editor failed with:
 *
 *     ERROR: 42703: column p.anon_name does not exist
 *     LINE 136: p.anon_name,
 *
 * Line 136 is inside public.public_link_identity_for(). The function is
 * SECURITY DEFINER and PostgreSQL validates the body at CREATE time, so the
 * failure is raised while the migration runs, not when the function is later
 * called. The live public.profiles table simply had no anon_name column.
 *
 * WHY THE EXISTING TESTS DID NOT CATCH IT
 * ---------------------------------------
 * tests/sql/anonymous-identity.fixture.mjs creates public.profiles WITH
 * `anon_name text` already present, so the fixture silently supplied the
 * column that the production database was missing. The dependency between
 * 202310005 and 202608210001 was therefore invisible to every test.
 *
 * WHAT THIS TEST ASSERTS
 * ----------------------
 * 1. 202310005 REQUIRES public.profiles.anon_name. Applying it to a schema
 *    without that column raises 42703 (the production error), and the
 *    transaction is rolled back -- 202310005 must not half-apply.
 * 2. 202310005 also REQUIRES the objects created by 202610210008
 *    (chat_name_overrides, profile_global_name_visibility) and the
 *    conversation/profile tables it joins.
 * 3. Once the anonymous-identity chain (202608210001 -> 202608240001 ->
 *    202610210007 -> 202610210008) has been applied, 202310005 applies
 *    cleanly and is idempotent on re-run.
 *
 * The point is not to test PostgreSQL's error message. It is to make the
 * dependency EXPLICIT in the repository, so that "apply 202310005 alone" can
 * never look like a supported operation again.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let PGlite;
try { ({ PGlite } = await import("@electric-sql/pglite")); }
catch { console.log("SKIP sql: anonymity migration prerequisites — install @electric-sql/pglite"); process.exit(0); }

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

const GATE = read("supabase/migrations/202610310005_global_anonymity_and_public_link_gate.sql");
const UNIQUE = read("supabase/migrations/202608210001_unique_identities.sql");
const STABLE = read("supabase/migrations/202608240001_stable_anon_names.sql");
const GLOBAL_NAMES = read("supabase/migrations/202610210007_global_anonymous_names.sql");
const CONSENT = read("supabase/migrations/202610210008_chat_name_consent.sql");

let failures = 0;
const ok = (cond, msg) => {
  if (cond) console.log(`  ok ${msg}`);
  else { console.log(`  not ok ${msg}`); failures += 1; }
};

/** A schema shaped like the live database: profiles WITHOUT anon_name. */
const schemaWithoutAnonName = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant anon, authenticated, service_role to postgres;
  grant usage on schema public to anon, authenticated, service_role;
  create schema auth;
  grant usage on schema auth to anon, authenticated, service_role;
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid $$;
  create function auth.role() returns text language sql stable as $$
    select current_setting('request.jwt.claims', true)::jsonb ->> 'role' $$;
  grant execute on function auth.uid(), auth.role() to anon, authenticated, service_role;
  create table auth.users(id uuid primary key);
  -- NO anon_name column: this is the production shape that broke the apply.
  -- Every OTHER column the anonymity chain needs is present, so the anon_name
  -- gap is the only failure -- which is exactly what production reported.
  create table public.profiles (
    id uuid primary key references auth.users(id), username text,
    display_name text, recovery_phrase_hash text,
    phone_number text, dial_code text, country text, country_code text,
    fcm_token text, email text, profile_completed boolean default false,
    avatar_url text, bio text, created_at timestamptz default now()
  );
  alter table public.profiles enable row level security;
  create policy profile_read on public.profiles for select using (true);
  create policy profile_write on public.profiles for insert with check (id = auth.uid());
  grant select, insert, update on public.profiles to anon, authenticated, service_role;
  create table public.conversations(id uuid primary key, user_a uuid, user_b uuid);
  alter table public.conversations enable row level security;
  create policy conversation_read on public.conversations for select using (auth.uid() in (user_a,user_b));
  grant select on public.conversations to authenticated;
`;

try {
  // -----------------------------------------------------------------------
  // 1. The production failure, reproduced.
  // -----------------------------------------------------------------------
  console.log("Applying 202310005 to a schema WITHOUT profiles.anon_name:");
  const db = new PGlite();
  await db.exec(schemaWithoutAnonName);

  let error = null;
  try {
    await db.exec(GATE);
  } catch (e) {
    error = e;
  }

  ok(error !== null, "202310005 fails when profiles.anon_name is missing");
  const message = error ? String(error.message ?? error) : "";
  ok(/anon_name/i.test(message), `the error names anon_name (got: ${message.split("\n")[0]})`);
  // The preflight block now raises an actionable P0001 naming the missing
  // prerequisite instead of the bare 42703. Both name anon_name; the point
  // is that the operator is told what to apply, not just what broke.
  ok(
    /missing prerequisites/i.test(message) || /42703|does not exist/i.test(message),
    "the error is the actionable preflight failure (or the raw 42703)"
  );
  ok(
    /202608210001/i.test(message),
    "the error names the migration that creates the missing column"
  );

  // The migration's own `begin;` left the transaction aborted, so roll it
  // back before inspecting what (if anything) was left behind.
  await db.exec("rollback;");

  // The migration wraps itself in begin/commit, so a failure must leave
  // NOTHING behind. A half-applied gate is worse than a failed apply.
  const leaked = await db.query(`
    select
      to_regclass('public.public_link_identity_visibility')::text as pref_table,
      (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'public_link_identity_for') as gate_fn
  `);
  ok(leaked.rows[0].pref_table === null, "a failed apply leaves no public_link_identity_visibility table");
  ok(leaked.rows[0].gate_fn === 0, "a failed apply leaves no public_link_identity_for function");
  await db.close();

  // -----------------------------------------------------------------------
  // 2. The prerequisite chain makes it apply cleanly.
  // -----------------------------------------------------------------------
  console.log("Applying the anonymous-identity chain, then 202310005:");
  const db2 = new PGlite();
  await db2.exec(schemaWithoutAnonName);

  // The chain, in the order the rollout document requires.
  await db2.exec(UNIQUE);
  const afterUnique = await db2.query(`
    select exists (
      select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'profiles' and column_name = 'anon_name'
    ) as has_anon_name
  `);
  ok(afterUnique.rows[0].has_anon_name, "202608210001 creates profiles.anon_name");

  await db2.exec(STABLE);
  await db2.exec(GLOBAL_NAMES);
  await db2.exec(CONSENT);

  const consentObjects = await db2.query(`
    select
      to_regclass('public.chat_name_overrides')::text as overrides_table,
      to_regclass('public.profile_global_name_visibility')::text as global_table
  `);
  ok(consentObjects.rows[0].overrides_table !== null, "202610210008 creates chat_name_overrides");
  ok(consentObjects.rows[0].global_table !== null, "202610210008 creates profile_global_name_visibility");

  // Now the gate applies.
  let gateError = null;
  try {
    await db2.exec(GATE);
  } catch (e) {
    gateError = e;
  }
  ok(gateError === null, `202310005 applies after the chain${gateError ? `: ${String(gateError.message).split("\n")[0]}` : ""}`);

  // Idempotent re-run, as the rollout document promises.
  let reapplyError = null;
  try {
    await db2.exec(GATE);
  } catch (e) {
    reapplyError = e;
  }
  ok(reapplyError === null, `202310005 re-applies cleanly${reapplyError ? `: ${String(reapplyError.message).split("\n")[0]}` : ""}`);

  // And the gate actually behaves.
  const fns = await db2.query(`
    select p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('public_link_identity_for','chat_identities_for','set_global_name_reveal','set_chat_name_visibility')
  `);
  const names = fns.rows.map((r) => r.proname).sort();
  ok(names.includes("public_link_identity_for"), "public_link_identity_for exists");
  ok(names.includes("chat_identities_for"), "chat_identities_for exists");
  ok(names.includes("set_global_name_reveal"), "set_global_name_reveal exists (retired writer)");
  ok(names.includes("set_chat_name_visibility"), "set_chat_name_visibility exists (retired writer)");

  await db2.close();

  // -----------------------------------------------------------------------
  // 3. The dependency is declared in the repository, not just in this test.
  // -----------------------------------------------------------------------
  console.log("The gate declares its prerequisites:");
  const head = GATE.slice(0, GATE.indexOf("begin;"));
  ok(/anon_name/.test(head), "the gate's header comment mentions anon_name");
  ok(/202608210001|unique_identities/.test(head), "the gate's header comment names 202608210001");
  ok(/202610210008|chat_name_consent/.test(head), "the gate's header comment names 202610210008");
  ok(/PREREQUISITES/.test(head), "the gate's header has a PREREQUISITES section");
  ok(
    /missing prerequisites/.test(GATE),
    "the gate has a preflight guard that raises an actionable error"
  );
} catch (e) {
  console.error("unexpected error:", e);
  failures += 1;
}

if (failures) {
  console.error(`\n${failures} anonymity-migration-prerequisite check(s) FAILED`);
  process.exit(1);
}
console.log("\nAnonymity migration prerequisites: the gate needs the anonymous-identity chain, and applies cleanly once it is present.");
