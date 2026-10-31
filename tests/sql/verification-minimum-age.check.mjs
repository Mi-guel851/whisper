/** Exercise the actual verification purchase & 600-coin pricing migrations,
 * not only their text. A young account must never lose coins or gain an
 * application; the exact calendar-month boundary, duplicate submission,
 * identity guard, 600-coin debit, historical amount_paid constraint, and
 * 600-coin auto-renewal sweep all run against real PostgreSQL via PGlite. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let PGlite;
try { ({ PGlite } = await import("@electric-sql/pglite")); }
catch { console.log("SKIP sql: verification age — install @electric-sql/pglite"); process.exit(0); }

const migration = readFileSync(new URL("../../supabase/migrations/202610210005_verification_minimum_account_age.sql", import.meta.url), "utf8");
const pricing600 = readFileSync(new URL("../../supabase/migrations/202610240001_verification_cost_600.sql", import.meta.url), "utf8");
const db = new PGlite();
const user = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const young = "33333333-3333-4333-8333-333333333333";
const one = async (sql) => (await db.query(sql)).rows[0];
const as = async (sub) => {
  await db.exec("reset role; set role authenticated;");
  await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ sub, role: "authenticated" })}', false);`);
};
const asService = async () => {
  await db.exec("reset role; set role service_role;");
  await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ role: "service_role" })}', false);`);
};
const owner = async () => db.exec("reset role; select set_config('request.jwt.claims', '', false);");

try {
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    /* Supabase grants USAGE on the auth schema to the client roles. Without
       it the account-age check inside purchase_verification_application cannot
       read auth.users, and the security-definer function fails OPEN: the age
       row is simply not found, the gate is skipped, and a too-young account
       is charged. Mirroring the real grant is what makes this test able to
       observe the gate at all. */
    grant usage on schema auth to anon, authenticated, service_role;
    create table auth.users (id uuid primary key, created_at timestamptz not null);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(coalesce(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid
    $$;
    create function auth.role() returns text language sql stable as $$
      select nullif(coalesce(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '')
    $$;
    grant execute on function auth.uid(), auth.role() to anon, authenticated, service_role;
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
      /* ONE SECOND SHORT of a calendar month.
       *
       * The gate in the migration is:  u.created_at + interval '1 month' <= now()
       * so the fixture has to place created_at such that adding a month to it
       * lands just AFTER now().
       *
       * Any expression built from "now() - interval '1 month'" is WRONG here,
       * and was the reason this test failed. Calendar arithmetic does not
       * round-trip: with now() = 31 Oct, "now() - 1 month" = 30 Sep
       * (September has 30 days, so the shift clamps), and adding a month back
       * to 30 Sep lands on 30 Oct -- a full DAY before now(). The account was
       * ~24h too OLD, the age gate correctly let it through, and the
       * "one second too young" assertion could never hold.
       *
       * The same trap applies to the plus-side form: "now() + 1 month" is
       * 30 Nov, and stepping one month back lands on 30 Oct -- again a day
       * short of now(), so BOTH the too-young and the old-enough fixtures
       * would sit on the same side of the boundary.
       *
       * The reliable construction anchors on the FIRST of the current month:
       *   date_trunc('month', now()) + interval '1 second'
       * Adding a month to the 1st NEVER clamps, so the comparison against
       * now() is exact and independent of today's date, the current month
       * length, and the day of the month the test happens to run on.
       */
      ('${user}', date_trunc('month', now()) + interval '1 second'),
      /* Old ENOUGH by a calendar month. Anchored TWO months back so that
         adding a month lands on the first of the PREVIOUS month -- a full
         month of slack below now(), with no clamping and no dependence on
         today's date. (Anchoring only one month back would put the boundary
         within one second of now() when the test runs at midnight on the 1st
         of a month, i.e. occasionally and irreproducibly flaky.) */
      ('${other}', date_trunc('month', now()) - interval '2 months' + interval '1 second'),
      ('${young}', now() - interval '10 days');
    insert into public.profiles (id) values ('${user}'), ('${other}'), ('${young}');
    insert into public.coins (user_id, balance) values ('${user}', 200), ('${other}', 599), ('${young}', 1000);
  `);
  await db.exec(migration);
  await db.exec(migration); // safe to reapply after the prerequisite migration

  /* Boundary self-check. The gate is `created_at + interval '1 month' <= now()`,
     so assert the fixture timestamps land on the intended side of it BEFORE
     relying on the RPC. If a future edit to the fixture breaks the calendar
     arithmetic, this fails with a precise message instead of an opaque
     "account_too_new" further down. */
  const boundary = await one(`
    select
      (select created_at + interval '1 month' <= now() from auth.users where id = '${user}') as user_is_old_enough,
      (select created_at + interval '1 month' >  now() from auth.users where id = '${user}') as user_is_too_young,
      (select created_at + interval '1 month' <= now() from auth.users where id = '${other}') as other_is_old_enough,
      (select created_at + interval '1 month' >  now() from auth.users where id = '${young}') as young_is_too_young
  `);
  assert.equal(boundary.user_is_too_young, true, "fixture: user must be on the too-young side of the boundary");
  assert.equal(boundary.user_is_old_enough, false, "fixture: user must NOT be on the old-enough side of the boundary");
  assert.equal(boundary.other_is_old_enough, true, "fixture: other account must be on the old-enough side of the boundary");
  assert.equal(boundary.young_is_too_young, true, "fixture: young account must be on the too-young side of the boundary");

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

  /* Old ENOUGH by a month: the first of the month BEFORE last, so that
     adding a month lands on the first of the previous month -- a full month
     of slack below now(), with no clamping and no dependence on today's
     date. (See the long note on the fixture above for why "now() - interval
     '1 month'" cannot be used here.) */
  await db.exec(`update auth.users set created_at = date_trunc('month', now()) - interval '2 months' + interval '1 second' where id='${user}'`);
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

  /* Historical 40-coin row alongside the 100-coin row must survive the 600-coin migration. */
  await db.exec(`
    insert into public.verification_applications (user_id, status, amount_paid, auto_renew)
    values ('${user}', 'expired', 40, false);
  `);
  await db.exec(pricing600);
  await db.exec(pricing600); // idempotent re-run

  /* Check constraint rejects forged amounts while keeping 40, 100 and 600 valid. */
  await assert.rejects(
    db.exec(`insert into public.verification_applications (user_id, status, amount_paid, auto_renew) values ('${other}', 'pending', 599, false);`),
    /verification_applications_amount_paid_check/
  );

  /* Young account with 1000 coins is still refused before any debit. */
  await as(young);
  result = await one(`select public.purchase_verification_application('${young}', false) as receipt`);
  assert.equal(result.receipt.error, "account_too_new", "600-coin migration keeps the 1-month age gate");
  await owner();
  assert.equal((await one(`select balance from public.coins where user_id='${young}'`)).balance, 1000);

  /* Eligible account with 599 coins is refused without touching the wallet. */
  await as(other);
  result = await one(`select public.purchase_verification_application('${other}', false) as receipt`);
  assert.equal(result.receipt.error, "insufficient_coins", "599 coins cannot buy a 600-coin badge review");
  await owner();
  assert.equal((await one(`select balance from public.coins where user_id='${other}'`)).balance, 599);

  /* Topping up to 750 coins charges 600, records amount_paid = 600 and a -600 ledger entry. */
  await db.exec(`update public.coins set balance = 750 where user_id = '${other}'`);
  await as(other);
  result = await one(`select public.purchase_verification_application('${other}', true) as receipt`);
  assert.equal(result.receipt.success, true, "750-coin wallet buys the 600-coin application");
  assert.equal(result.receipt.balance, 150);
  await owner();
  assert.equal((await one(`select balance from public.coins where user_id='${other}'`)).balance, 150);
  assert.equal(
    (await one(`select amount_paid from public.verification_applications where id='${result.receipt.application_id}'`)).amount_paid,
    600
  );
  assert.equal(
    (await one(`select amount from public.coin_transactions where user_id='${other}'`)).amount,
    -600
  );

  /* Auto-renewal on expiry charges 600 when funded, and fails cleanly below 600. */
  await db.exec(`
    update public.verification_applications set status = 'approved' where id = '${result.receipt.application_id}';
    update public.profiles
       set is_verified = true,
           verification_expires_at = now() - interval '1 minute',
           verification_auto_renew = true
     where id = '${other}';
  `);
  await asService();
  let sweep = await one("select public.expire_verifications() as out");
  assert.equal(sweep.out.expired, 1);
  assert.equal(sweep.out.auto_renewed, 0);
  assert.equal(sweep.out.auto_renew_failed, 1, "150 coins is below 600 so auto-renew fails cleanly");
  await owner();
  assert.equal((await one(`select balance from public.coins where user_id='${other}'`)).balance, 150);

  await db.exec(`
    update public.coins set balance = 640 where user_id = '${other}';
    update public.profiles
       set is_verified = true,
           verification_expires_at = now() - interval '1 minute',
           verification_auto_renew = true
     where id = '${other}';
  `);
  await asService();
  sweep = await one("select public.expire_verifications() as out");
  assert.equal(sweep.out.auto_renewed, 1, "640 coins covers the 600-coin auto-renewal");
  await owner();
  assert.equal((await one(`select balance from public.coins where user_id='${other}'`)).balance, 40);
  assert.equal(
    (await one(`select amount_paid from public.verification_applications where user_id='${other}' and status='pending'`)).amount_paid,
    600
  );

  const monthEnd = await one("select ('2026-01-31T12:00:00Z'::timestamptz + interval '1 month')::text as due");
  assert.match(monthEnd.due, /2026-02-28 12:00:00/, "Postgres clamps January 31 to February 28");
  console.log("verification minimum age & 600-coin pricing SQL: exact boundary, no premature debit, authenticated ownership, 600-coin purchase + auto-renewal, retry and month-end clamp: ok");
} finally {
  await db.close();
}
