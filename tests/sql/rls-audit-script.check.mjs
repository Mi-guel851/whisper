/**
 * PROVE supabase/scripts/rls-audit.sql ACTUALLY DETECTS A BROKEN DATABASE.
 *
 * Same arrangement as the rest of this folder: PGlite only, outside the app
 * dependency tree, `npm run test:sql`. A runner without PGlite reports a skip.
 *
 * WHY A DIAGNOSTIC SCRIPT NEEDS A TEST
 *
 * The script is read-only SQL that an operator pastes into the Supabase editor
 * after changing the four tables whose policies live outside this repository.
 * Nothing else in the build runs it, so a typo in it is invisible until the day
 * someone trusts its output — and this file exists because there was one: the
 * first draft read `pg_policy.policyname`, which is the column name in the
 * pg_policies VIEW, not the pg_policy CATALOG, and the whole script failed with
 * "column p.policyname does not exist". A health check that cannot run is worse
 * than no health check, because it is assumed to have passed.
 *
 * So the script is run twice here, against two databases built from the same
 * fixture:
 *
 *   CASE A  deliberately broken — `profiles` readable with `using (true)`,
 *           `messages` scoped to "is signed in" rather than to the recipient,
 *           `direct_messages` and `conversations` with no policy at all, the
 *           sender-identity and recovery-phrase columns still granted, the
 *           pre-202610060003 client-writable `coins` policy, and `admin_actions`
 *           open to everyone with a write policy.
 *   CASE B  the same fixture hardened the way the real migrations do it, then
 *           202610060003 applied on top.
 *
 * Nine checks must read FAIL in A and PASS in B. Everything else must read the
 * same in both, which is what stops the script crying wolf.
 *
 * ONE THING CASE B HAS TO GET RIGHT, BECAUSE THE SCRIPT CHECKS IT
 *
 * A column-level REVOKE does nothing while a table-level SELECT grant survives:
 * Postgres evaluates the table grant first and never reaches the column list.
 * Case B therefore revokes the table grant and re-grants only the safe columns,
 * exactly as 202609100002 and 202609100003 do for `messages`. Checks 6 and 7
 * report FAIL until both halves are done, which is the correct answer rather
 * than a false alarm — a "revoked" column behind a live table grant is still
 * readable by every signed-in user.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log("SKIP sql: rls-audit script check — install @electric-sql/pglite to run this");
  process.exit(0);
}

const script = readFileSync(new URL("../../supabase/scripts/rls-audit.sql", import.meta.url), "utf8");
const migration = readFileSync(new URL("../../supabase/migrations/202610060003_coin_wallet_client_write_revocation.sql", import.meta.url), "utf8");

const build = async () => {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    grant anon, authenticated, service_role to postgres;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    create schema auth;
    grant usage on schema auth to anon, authenticated, service_role;
    create table auth.users (id uuid primary key, email text);
    grant all on table auth.users to anon, authenticated, service_role;
    create or replace function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid $$;
    create or replace function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
    grant execute on function auth.uid() to anon, authenticated, service_role;
    grant execute on function auth.jwt() to anon, authenticated, service_role;

    create table public.profiles (id uuid primary key, recovery_phrase_hash text, phone text);
    create table public.messages (id uuid primary key, recipient_id uuid, message text,
      sender_country text, sender_state text, sender_city text, sender_device text,
      sender_username text, sender_email_name text, sender_user_id uuid);
    create table public.direct_messages (id uuid primary key, conversation_id uuid, sender_id uuid);
    create table public.conversations (id uuid primary key, user_a uuid, user_b uuid);
    create table public.coins (user_id uuid primary key, balance integer not null default 0);
    create table public.coin_transactions (id uuid primary key default gen_random_uuid(), user_id uuid);
    create table public.notifications (id uuid primary key default gen_random_uuid(), user_id uuid);
    create table public.admin_actions (id uuid primary key default gen_random_uuid(), admin_id uuid);
    alter table public.profiles enable row level security;
    alter table public.messages enable row level security;
    alter table public.direct_messages enable row level security;
    alter table public.conversations enable row level security;
    alter table public.coins enable row level security;
    alter table public.coin_transactions enable row level security;
    alter table public.notifications enable row level security;
    alter table public.admin_actions enable row level security;
  `);
  return db;
};

/* Rows, not a map: checks 1 and 2 emit one row PER TABLE, and collapsing them
   into an object would silently keep only the last and hide a FAIL. */
const report = async (db) => (await db.query(script)).rows;
const statusOf = (rows, check, table) => {
  const hit = rows.find((r) => r.check_name === check && (table === undefined || r.table_name === table));
  assert.ok(hit, `no row for "${check}"${table ? ` / ${table}` : ""}`);
  return hit.status;
};

/* ---------- CASE A: the broken database ---------- */
let db = await build();
await db.exec(`
  -- over-permissive profiles read
  create policy profiles_read on public.profiles for select using (true);
  -- messages: a SELECT policy that does NOT scope to the recipient
  create policy messages_read on public.messages for select using (auth.uid() is not null);
  -- direct_messages: no policy at all
  -- coins: the pre-202610060003 client-writable wallet
  create policy "Users can read own coins" on public.coins for select using (auth.uid() = user_id);
  create policy "Users can insert own coins row" on public.coins for insert with check (auth.uid() = user_id);
  -- admin_actions: open to everyone, with a write policy
  create policy aa_read on public.admin_actions for select using (true);
  create policy aa_write on public.admin_actions for insert with check (true);
`);
const broken = await report(db);
console.log("=== CASE A: deliberately broken database ===");
for (const r of broken) console.log(`  ${r.status}  ${r.check_name}  [${r.table_name}]`);

/* ---------- CASE B: the hardened database ---------- */
db = await build();
await db.exec(`
  create policy profiles_self_read on public.profiles for select using (auth.uid() = id);
  create policy messages_recipient on public.messages for select using (auth.uid() = recipient_id);

  /* Exactly what 202609100002 + 202609100003 do, and the order matters: a
     column-level REVOKE is inert while a table-level SELECT grant survives, so
     the table grant goes first and only the safe columns come back. */
  revoke select on table public.profiles from public, anon, authenticated;
  grant select (id, phone) on public.profiles to anon, authenticated;
  revoke select on table public.messages from public, anon, authenticated;
  grant select (id, recipient_id, message) on public.messages to anon, authenticated;
  create policy dm_member on public.direct_messages for select using (
    exists (select 1 from public.conversations c where c.id = direct_messages.conversation_id
              and (c.user_a = auth.uid() or c.user_b = auth.uid())));
  create policy conv_member on public.conversations for select using (auth.uid() = user_a or auth.uid() = user_b);
  create policy "Users can read own coins" on public.coins for select using (auth.uid() = user_id);
  create policy aa_admin on public.admin_actions for select using (
    lower(btrim(auth.jwt() ->> 'email')) = any (
      string_to_array(nullif(current_setting('app.admin_emails', true), ''), ',')));
`);
await db.exec(migration);
const fixed = await report(db);
console.log("\n=== CASE B: hardened database (after 202610060003) ===");
for (const r of fixed) console.log(`  ${r.status}  ${r.check_name}  [${r.table_name}]`);

/* ---------- assertions ---------- */
const mustFlip = [
  ["2. client-readable tables have at least one policy", "direct_messages"],
  ["3. messages SELECT policy is recipient-scoped", "messages"],
  ["4. direct_messages SELECT policy is membership-scoped", "direct_messages"],
  ["5. profiles SELECT policy is not using(true)", "profiles"],
  ["6. profiles.recovery_phrase_hash revoked from client roles", "profiles"],
  ["7. messages sender-identity columns revoked from client roles", "messages"],
  ["8. coins not writable by client roles (AUDIT 2026-10-06 §5)", "coins"],
  ["9. coins carries no INSERT policy", "coins"],
  ["10. admin_actions readable only by an allowlisted admin", "admin_actions"],
];
for (const [check, table] of mustFlip) {
  assert.equal(statusOf(broken, check, table), "FAIL", `broken DB: "${check}" [${table}]`);
  assert.equal(statusOf(fixed, check, table), "PASS", `hardened DB: "${check}" [${table}]`);
}
/* And the checks that must NOT cry wolf: RLS really is on everywhere in both. */
for (const t of ["profiles","messages","direct_messages","conversations","coins","notifications","admin_actions"]) {
  assert.equal(statusOf(broken, "1. row level security enabled", t), "PASS", `RLS on ${t}`);
  assert.equal(statusOf(fixed, "1. row level security enabled", t), "PASS", `RLS on ${t}`);
}
/* Case A leaves conversations policy-less too, so only the two tables it does
   give a policy to are asserted as no-false-alarm here. */
for (const t of ["profiles","messages"]) {
  assert.equal(statusOf(broken, "2. client-readable tables have at least one policy", t), "PASS", `policy on ${t}`);
  assert.equal(statusOf(fixed, "2. client-readable tables have at least one policy", t), "PASS", `policy on ${t}`);
}
console.log(`\nOK: ${mustFlip.length} checks flip FAIL -> PASS between the broken and hardened databases,`);
console.log("    and the 17 RLS-enabled/policy-present checks stay PASS in both (no false alarms).");
