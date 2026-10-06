/**
 * EXECUTE THE TWO ADMIN PASSWORD-RESET MIGRATIONS AGAINST POSTGRES (PGlite).
 *
 * Same arrangement as tests/sql/feed-photo-mode.check.mjs and
 * tests/sql/native-sticker-call.check.mjs: this stays out of the app dependency
 * tree. Install PGlite locally with
 *
 *   npm i --no-save --no-package-lock @electric-sql/pglite
 *
 * then run `npm run test:sql`. A runner without PGlite reports a clear skip.
 *
 * WHY THIS EXISTS ALONGSIDE tests/admin-password-reset.test.mjs
 *
 * That file runs the TypeScript. It cannot tell you whether the SQL parses,
 * whether the trigger fires, whether the rebuilt read model returns the columns
 * it claims to, or whether the RLS policy actually denies. Those are the four
 * ways this feature can be silently broken by a migration, and only a real
 * Postgres can answer them.
 *
 * The fixture below builds the smallest schema the migrations touch — profiles,
 * coins, auth.users, user_is_banned, the three auth helpers — plus the anon /
 * authenticated / service_role roles. Supabase's own `profiles` RLS policies are
 * NOT in this repository (they were written in the dashboard), so the fixture
 * grants a permissive self-update policy and lets the trigger do the guarding,
 * which is exactly the arrangement the migration was written for.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log(
    "SKIP sql: admin password-reset migrations — install @electric-sql/pglite to run this check"
  );
  process.exit(0);
}

const migration1 = readFileSync(
  new URL("../../supabase/migrations/202610060001_profiles_must_change_password.sql", import.meta.url),
  "utf8"
);
const migration2 = readFileSync(
  new URL("../../supabase/migrations/202610060002_admin_actions.sql", import.meta.url),
  "utf8"
);

const db = new PGlite();
const pass = (label) => console.log(`  ok   ${label}`);
const sql = async (query, params) => (await db.query(query, params)).rows;

/* PGlite keeps one session, so `reset role` does NOT clear the JWT GUCs set
   with set_config(..., false). Every transition below is therefore explicit:
   the role and the claims always move together, exactly as PostgREST moves them
   in production. */
const asRole = async (role, claims) => {
  await db.exec("reset role;");
  await db.exec(`set role ${role};`);
  await db.exec(
    claims
      ? `select set_config('request.jwt.claims', '${JSON.stringify(claims).replace(/'/g, "''")}', false);`
      : "select set_config('request.jwt.claims', '', false);"
  );
};

const ADMIN = "mfonisobassey851@gmail.com";
const NOT_ADMIN = "someone.else@gmail.com";
const ALICE = "11111111-1111-1111-1111-111111111111";
const BOB = "22222222-2222-2222-2222-222222222222";

/* ------------------------------------------------------------------------- */
/* Fixture: the smallest schema these migrations touch.                       */
/* ------------------------------------------------------------------------- */

await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  /* BYPASSRLS is part of Supabase's actual service_role definition, and the
     whole service-role path in this feature depends on it: the Edge Function
     writes admin_actions and reads every profile without a policy applying. A
     plain role here would make those calls return zero rows and the test would
     be asserting something production does not do. */
  create role service_role nologin bypassrls;

  create schema auth;
  grant usage on schema auth to anon, authenticated, service_role;

  create table auth.users (
    id uuid primary key,
    email text,
    last_sign_in_at timestamptz
  );

  /* The three helpers the migrations call, mimicking Supabase's real ones so a
     policy written against auth.jwt() behaves here as it does in production. */
  create function auth.uid() returns uuid language sql stable as $$
    select coalesce(
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
    )::uuid
  $$;
  create function auth.role() returns text language sql stable as $$
    select coalesce(
      nullif(current_setting('request.jwt.claim.role', true), ''),
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
    )
  $$;
  create function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
  $$;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant execute on function auth.role() to anon, authenticated, service_role;
  grant execute on function auth.jwt() to anon, authenticated, service_role;

  create table public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    username text,
    display_name text,
    phone_number text,
    dial_code text,
    country text,
    created_at timestamptz default now(),
    profile_completed boolean default false,
    is_admin boolean default false
  );

  create table public.coins (
    user_id uuid primary key references auth.users(id) on delete cascade,
    balance integer default 0
  );

  create function public.user_is_banned(p_user uuid) returns boolean
  language sql stable as $$ select false $$;

  /* The dashboard-written policies these migrations assume exist. Permissive on
     purpose: the point is to prove the TRIGGER is what restricts the flag, not
     the policy. */
  alter table public.profiles enable row level security;
  create policy profiles_self on public.profiles
    for all to authenticated using (true) with check (true);

  grant usage on schema public to anon, authenticated, service_role;
  grant all on all tables in schema public to anon, authenticated, service_role;
  grant execute on all functions in schema public to anon, authenticated, service_role;

  /* Supabase grants every new public table to all three roles by default, and
     admin_actions is created by the migration rather than by this fixture — so
     the default has to be in place for the migration's own revokes to mean
     anything. Without this line service_role would have no privileges at all on
     a table it is supposed to write, and the test would pass for the wrong
     reason. */
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

  insert into auth.users (id, email, last_sign_in_at) values
    ('${ALICE}', '${ADMIN}', now() - interval '1 hour'),
    ('${BOB}', '${NOT_ADMIN}', null);
  insert into public.profiles (id, username) values ('${ALICE}', 'alice'), ('${BOB}', 'bob');
  insert into public.coins (user_id, balance) values ('${ALICE}', 10), ('${BOB}', 0);
`);

/* ------------------------------------------------------------------------- */
/* Migration 1: the two columns, the guard, the rebuilt read models.          */
/* ------------------------------------------------------------------------- */

await db.exec(migration1);
pass("202610060001 applies cleanly");

const columns = await sql(`
  select column_name, data_type, column_default, is_nullable
  from information_schema.columns
  where table_schema = 'public' and table_name = 'profiles'
    and column_name in ('must_change_password', 'temp_password_set_at')
  order by column_name
`);
assert.equal(columns.length, 2, "both columns must exist");
const byName = Object.fromEntries(columns.map((c) => [c.column_name, c]));
assert.equal(byName.must_change_password.data_type, "boolean");
assert.equal(byName.must_change_password.column_default, "false");
assert.equal(byName.must_change_password.is_nullable, "NO", "the flag is NOT NULL after convergence");
assert.equal(byName.temp_password_set_at.data_type, "timestamp with time zone");
assert.equal(byName.temp_password_set_at.is_nullable, "YES");
pass("profiles.must_change_password boolean NOT NULL default false, temp_password_set_at timestamptz");

const partialIndex = await sql(`
  select indexdef from pg_indexes
  where schemaname = 'public' and indexname = 'profiles_pending_password_change_idx'
`);
assert.equal(partialIndex.length, 1);
assert.match(partialIndex[0].indexdef, /WHERE must_change_password/);
pass("the sweep rides a partial index over flagged rows only");

/* The rebuilt read model returns the two new columns and the new filter. */
const page = await sql("select * from public.admin_users_page(null, 'all', 25, null, null)");
assert.equal(page.length, 2);
assert.ok("must_change_password" in page[0], "admin_users_page must return must_change_password");
assert.ok("temp_password_set_at" in page[0], "admin_users_page must return temp_password_set_at");
assert.equal(page[0].must_change_password, false);
pass("admin_users_page returns must_change_password and temp_password_set_at");

/* Service-role only, as 202609080003 §B5 requires and as this migration
   re-applies after dropping and recreating both functions. */
await db.exec(`set role authenticated;`);
await assert.rejects(
  () => db.query("select * from public.admin_users_page(null, 'all', 25, null, null)"),
  /server-side only|permission denied/,
  "admin_users_page must be unreachable from a client role"
);
await db.exec(`reset role;`);
pass("admin_users_page stays EXECUTE-revoked from authenticated after the rebuild");

/* ------------------------------------------------------------------------- */
/* The guard trigger, as an ordinary signed-in user.                          */
/* ------------------------------------------------------------------------- */

await asRole("authenticated", { sub: BOB, role: "authenticated", email: NOT_ADMIN });

/* A client cannot SET the flag. */
await assert.rejects(
  () => db.query("update public.profiles set must_change_password = true where id = $1", [BOB]),
  /WH004|only be set by Whisper staff/
);
pass("a client cannot set must_change_password on its own row");

await assert.rejects(
  () => db.query("update public.profiles set must_change_password = true where id = $1", [ALICE]),
  /WH004|only be set by Whisper staff/
);
pass("a client cannot set must_change_password on anyone else's row");

/* An unrelated update from a client leaves the flag alone, because PostgREST
   sends only the columns in the PATCH body and the trigger compares by value. */
await db.exec(`update public.profiles set display_name = 'Bobby' where id = '${BOB}'`);
pass("an unrelated client update is not blocked by the guard");

/* Service role sets the flag, as the Edge Function does. */
await asRole("postgres", null);
await db.exec(
  `update public.profiles set must_change_password = true, temp_password_set_at = now() - interval '25 hours' where id = '${BOB}'`
);
const flagged = await sql("select must_change_password, temp_password_set_at from public.profiles where id = $1", [BOB]);
assert.equal(flagged[0].must_change_password, true);
assert.ok(flagged[0].temp_password_set_at, "temp_password_set_at was written");
pass("the service role can set the flag and stamp it");

/* Another user cannot clear it. */
await asRole("authenticated", { sub: ALICE, role: "authenticated", email: ADMIN });
await assert.rejects(
  () =>
    db.query(
      "update public.profiles set must_change_password = false, temp_password_set_at = null where id = $1",
      [BOB]
    ),
  /WH004|only be changed by Whisper staff/
);
pass("no client can clear another account's flag");

/* The owner can — that is the /change-password path. */
await asRole("authenticated", { sub: BOB, role: "authenticated", email: NOT_ADMIN });
await db.exec(
  "update public.profiles set must_change_password = false, temp_password_set_at = null where id = '" + BOB + "'"
);
const cleared = await sql("select must_change_password, temp_password_set_at from public.profiles where id = $1", [BOB]);
assert.equal(cleared[0].must_change_password, false);
assert.equal(cleared[0].temp_password_set_at, null);
pass("the owner can clear their own flag — the /change-password write");

/* A signup cannot arrive pre-flagged. */
const CAROL = "33333333-3333-3333-3333-333333333333";
await asRole("postgres", null);
await db.exec(`insert into auth.users (id, email) values ('${CAROL}', 'carol@example.com')`);
await asRole("authenticated", { sub: CAROL, role: "authenticated", email: "carol@example.com" });
await db.exec(
  `insert into public.profiles (id, username, must_change_password) values ('${CAROL}', 'carol', true)`
);
const carol = await sql("select must_change_password, temp_password_set_at from public.profiles where id = $1", [CAROL]);
assert.equal(carol[0].must_change_password, false, "a signup cannot arrive pre-flagged");
assert.equal(carol[0].temp_password_set_at, null);
pass("a signup is coerced to unflagged on insert");

await asRole("postgres", null);

/* The pending_reset filter now has something to match. */
await db.exec(
  `update public.profiles set must_change_password = true, temp_password_set_at = now() - interval '25 hours' where id = '${BOB}'`
);
const pending = await sql("select id from public.admin_users_page(null, 'pending_reset', 25, null, null)");
assert.deepEqual(pending.map((r) => r.id), [BOB], "pending_reset returns exactly the flagged account");
assert.equal(await sql("select public.admin_users_count(null, 'pending_reset')").then((r) => r[0].admin_users_count), 1);
pass("the pending_reset filter and its count agree");

/* ------------------------------------------------------------------------- */
/* Migration 2: admin_actions, RLS, and the sweep.                            */
/* ------------------------------------------------------------------------- */

await db.exec(migration2);
pass("202610060002 applies cleanly");

const actionsColumns = await sql(`
  select column_name, data_type, column_default
  from information_schema.columns
  where table_schema = 'public' and table_name = 'admin_actions'
  order by ordinal_position
`);
assert.deepEqual(
  actionsColumns.map((c) => c.column_name),
  ["id", "admin_id", "action_type", "target_user_id", "created_at", "metadata"]
);
assert.equal(actionsColumns.find((c) => c.column_name === "action_type").data_type, "text");
assert.equal(actionsColumns.find((c) => c.column_name === "metadata").column_default, "'{}'::jsonb");
pass("admin_actions has exactly the six columns the brief specified");

const rls = await sql("select relrowsecurity from pg_class where oid = 'public.admin_actions'::regclass");
assert.equal(rls[0].relrowsecurity, true, "RLS must be enabled");
const policies = await sql("select polname, polcmd from pg_policy where polrelid = 'public.admin_actions'::regclass");
assert.equal(policies.length, 1, "exactly one policy");
assert.equal(policies[0].polcmd, "r", "and it is a SELECT policy");
assert.equal(policies[0].polname, "Admins can read admin_actions");
pass("RLS is on with a single SELECT policy — nothing can write the trail from a client");

/* --- The sweep, as service role ----------------------------------------- */
await asRole("service_role", { role: "service_role" });
const firstSweep = await sql("select public.flag_stale_temp_passwords()");
assert.equal(firstSweep[0].flag_stale_temp_passwords, 1, "Bob's 25-hour-old temp password is logged");

const secondSweep = await sql("select public.flag_stale_temp_passwords()");
assert.equal(secondSweep[0].flag_stale_temp_passwords, 0, "the sweep must not log the same expiry twice");
pass("flag_stale_temp_passwords logs a stale temp password once, and only once");

const logged = await sql(
  "select action_type, admin_id, target_user_id, metadata from public.admin_actions"
);
assert.equal(logged.length, 1);
assert.equal(logged[0].action_type, "temp_password_expired");
assert.equal(logged[0].target_user_id, BOB);
assert.equal(logged[0].admin_id, null, "the sweep has no admin to attribute");
assert.ok(Number(logged[0].metadata.hours_outstanding) >= 24, "the metadata records how stale it is");
/* The metadata is an allowlist of keys, checked exactly: a future edit that
   added the password here would have to change this line to get past it. */
assert.deepEqual(
  Object.keys(logged[0].metadata).sort(),
  ["hours_outstanding", "source", "temp_password_set_at"],
  "the audit row must carry only these three keys — never the password"
);
assert.equal(typeof logged[0].metadata.hours_outstanding, "number");
pass("the audit row carries the age and nothing sensitive");

/* A password issued in the last 24 hours is not stale, and must not be logged. */
await db.exec(
  `update public.profiles set temp_password_set_at = now() - interval '1 hour' where id = '${BOB}'`
);
const fresh = await sql("select public.flag_stale_temp_passwords()");
assert.equal(fresh[0].flag_stale_temp_passwords, 0, "a temp password under 24 hours old is not logged");
pass("a temp password inside its 24 hours is left alone");

/* A SECOND issuance that goes stale gets its own row. The dedup is "no warning
   since this password was issued", so the earlier warning has to predate the
   new issuance for this to fire — which is exactly the real sequence: warn,
   admin resets again, that one also goes stale, warn again. */
await db.exec(`update public.admin_actions set created_at = now() - interval '48 hours'`);
await db.exec(
  `update public.profiles set temp_password_set_at = now() - interval '25 hours' where id = '${BOB}'`
);
const thirdSweep = await sql("select public.flag_stale_temp_passwords()");
assert.equal(thirdSweep[0].flag_stale_temp_passwords, 1, "a second issuance that goes stale is logged again");
assert.equal(
  (await sql("select public.flag_stale_temp_passwords()"))[0].flag_stale_temp_passwords,
  0,
  "and the second issuance is not logged twice either"
);
pass("a second issuance that also goes stale is logged once, on its own");

/* --- RLS from a client role --------------------------------------------- */
await asRole("authenticated", { sub: ALICE, role: "authenticated", email: ADMIN });

/* No GUC set: the allowlist is empty, so even the admin's own token sees
   nothing. Locked by default is the only safe reading of "no allowlist". */
const beforeGuc = await sql("select count(*)::int as n from public.admin_actions");
assert.equal(beforeGuc[0].n, 0, "with no app.admin_emails set, nothing is readable");
pass("an unconfigured allowlist denies rather than allows");

/* A comma-separated list WITH A CAPITAL and a space, matched against a JWT
   email in a different case: lib/admin/emails.ts compares lowercased and
   trimmed, and so does this policy. */
await db.exec(`select set_config('app.admin_emails', ' ${ADMIN.toUpperCase()} , other.admin@example.com ', false);`);
const afterGuc = await sql("select count(*)::int as n from public.admin_actions");
assert.equal(afterGuc[0].n, 2, "an allowlisted email reads the trail, whatever the casing or spacing");
pass("the allowlist is comma-split, trimmed and case-insensitive on both sides");

await asRole("authenticated", { sub: BOB, role: "authenticated", email: NOT_ADMIN });
const otherUser = await sql("select count(*)::int as n from public.admin_actions");
assert.equal(otherUser[0].n, 0, "an account that is not on the allowlist sees nothing");
pass("a non-allowlisted account sees no rows");

await assert.rejects(
  () => db.query("insert into public.admin_actions (action_type) values ('forged')"),
  /row-level security|permission denied/
);
await assert.rejects(
  () => db.query("delete from public.admin_actions"),
  /row-level security|permission denied/
);
pass("a client cannot insert or delete audit rows");

await assert.rejects(
  () => db.query("select public.flag_stale_temp_passwords()"),
  /Not authorized|permission denied/
);
pass("flag_stale_temp_passwords is not callable from a client role");

await asRole("postgres", null);

/* Deleting a user must not delete the audit trail. */
await db.exec(`delete from auth.users where id = '${BOB}'`);
const survived = await sql("select target_user_id from public.admin_actions where target_user_id is null");
assert.equal(survived.length, 2, "the rows survive their target, with a null reference");
pass("deleting an account leaves its audit rows behind (on delete set null)");

await db.close();

console.log(
  "PASS admin password-reset SQL: schema, guard trigger, read models, RLS and the idempotent sweep"
);
