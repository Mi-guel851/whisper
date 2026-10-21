/** Exercise the actual verification purchase migration, not only its text.
 * A young account must never lose coins or gain an application; the exact
 * calendar-month boundary, duplicate submission and identity guard all run in
 * one Postgres transaction. PGlite is optional, like the other SQL checks. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let PGlite;
try { ({ PGlite } = await import("@electric-sql/pglite")); }
catch { console.log("SKIP sql: verification age — install @electric-sql/pglite"); process.exit(0); }

const migration = readFileSync(new URL("../../supabase/migrations/202610210005_verification_minimum_account_age.sql", import.meta.url), "utf8");
const db = new PGlite();
const user = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const one = async (sql) => (await db.query(sql)).rows[0];
const as = async (sub) => {
  await db.exec("reset role; set role authenticated;");
  await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ sub })}', false);`);
};
const owner = async () => db.exec("reset role; select set_config('request.jwt.claims', '', false);");

try {
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key, created_at timestamptz not null);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(coalesce(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid
    $$;
    grant execute on function auth.uid() to authenticated;
    create table public.profiles (
      id uuid primary key, is_verified boolean default false,
      verification_expires_at timestamptz,
      verification_auto_renew boolean default false
    );
    create function public.user_is_verified(target_user uuid) returns boolean
      language sql stable as $$
        select coalesce((select is_verified and verification_expires_at > now()
          from public.profiles where id = target_user), false)
      $$;
    create table public.coins (user_id uuid primary key, balance integer not null, updated_at timestamptz);
    create function public.ensure_coin_wallet(target_user uuid) returns void
      language plpgsql as $$ begin
        insert into public.coins (user_id,balance) values (target_user,0)
        on conflict (user_id) do nothing;
      end $$;
    create table public.verification_applications (
      id uuid primary key default gen_random_uuid(), user_id uuid, status text,
      amount_paid integer, auto_renew boolean
    );
    create table public.coin_transactions (
      user_id uuid, transaction_type text, amount integer, description text, metadata jsonb
    );
    create table public.notifications (
      user_id uuid, type text, title text, body text, source_id uuid
    );
    insert into auth.users values
      ('${user}', now() - interval '1 month' + interval '1 second'),
      ('${other}', now() - interval '2 months');
    insert into public.profiles (id) values ('${user}'), ('${other}');
    insert into public.coins (user_id, balance) values ('${user}', 200), ('${other}', 200);
  `);
  await db.exec(migration);
  await db.exec(migration); // safe to reapply after the prerequisite migration

  await as(user);
  let result = await one(`select public.purchase_verification_application('${user}', false) as receipt`);
  assert.equal(result.receipt.error, "account_too_new", "one second too young is ineligible");
  await owner();
  assert.equal((await one(`select balance from public.coins where user_id='${user}'`)).balance, 200);
  assert.equal((await one("select count(*)::integer as total from public.verification_applications")).total, 0);
  assert.equal((await one("select count(*)::integer as total from public.coin_transactions")).total, 0);
  assert.equal((await one("select count(*)::integer as total from public.notifications")).total, 0);

  await as(other);
  result = await one(`select public.purchase_verification_application('${user}', false) as receipt`);
  assert.equal(result.receipt.error, "unauthorized", "another account cannot buy on this user's behalf");
  await owner();

  await db.exec(`update auth.users set created_at = now() - interval '1 month' - interval '1 second' where id='${user}'`);
  await as(user);
  result = await one(`select public.purchase_verification_application('${user}', true) as receipt`);
  assert.equal(result.receipt.success, true, "older than one month can apply");
  assert.equal(result.receipt.balance, 100);
  result = await one(`select public.purchase_verification_application('${user}', true) as receipt`);
  assert.equal(result.receipt.error, "already_pending", "retry cannot charge twice");
  await owner();
  assert.equal((await one(`select balance from public.coins where user_id='${user}'`)).balance, 100);
  assert.equal((await one("select count(*)::integer as total from public.verification_applications")).total, 1);
  assert.equal((await one("select count(*)::integer as total from public.coin_transactions")).total, 1);
  assert.equal((await one("select count(*)::integer as total from public.notifications")).total, 1);
  assert.equal((await one(`select verification_auto_renew as enabled from public.profiles where id='${user}'`)).enabled, true);

  const monthEnd = await one("select ('2026-01-31T12:00:00Z'::timestamptz + interval '1 month')::text as due");
  assert.match(monthEnd.due, /2026-02-28 12:00:00/, "Postgres clamps January 31 to February 28");
  console.log("verification minimum age SQL: exact boundary, no premature debit, authenticated ownership, one atomic purchase, retry and month-end clamp: ok");
} finally {
  await db.close();
}
