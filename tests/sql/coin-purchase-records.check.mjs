/**
 * The purchase-record migration, executed against a real Postgres (PGlite).
 *
 * What is proven here, in SQL rather than in a mock:
 *
 *   * a pending purchase is created only by the service role, only once per
 *     reference, and never re-owned;
 *   * fulfilment refuses an amount or currency that does not match the row the
 *     server wrote at checkout;
 *   * a successful fulfilment credits the exact quantity, writes one ledger
 *     row and completes the purchase in the same transaction;
 *   * a replay (webhook retry, verify racing the webhook, an admin running the
 *     recovery twice) reports already_credited and moves nothing;
 *   * a ledger failure rolls back BOTH the balance and the completion, and a
 *     retry then credits exactly once;
 *   * the legacy entry point (credit_verified_payment, used by installed app
 *     builds) shares the same replay guard — a reference credited by one path
 *     cannot be credited again by the other;
 *   * clients cannot execute any of these functions or write these tables, and
 *     a signed-in user can read only their own purchases;
 *   * the reconciliation function returns both sides of the join, so a paid
 *     purchase with no credit is visible.
 *
 * PGlite is a single session: this does NOT measure concurrent request
 * throughput. It measures the transaction and permission behaviour.
 *
 * Run: node tests/sql/coin-purchase-records.check.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const OWNER = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
const asService = () => db.exec(`select set_config('test.role','service_role',false)`);
const asRole = async (role) => {
  await db.exec(`set role ${role}; select set_config('test.role','${role}',false)`);
};
const resetRole = () => db.exec("reset role");

const begin = (owner, reference, coins = 1000, amount = null, currency = "NGN") =>
  one(
    `select * from begin_coin_purchase($1,$2,$3,$4,$5,$6,$7)`,
    [owner, reference, coins, amount ?? coins * 1000, currency, "ngn", "whisper.anonymous.app@gmail.com"]
  );

const fulfill = (reference, amount, currency = "NGN", transactionId = null) =>
  one(`select * from fulfill_coin_purchase($1,$2,$3,$4,$5,$6)`, [
    reference,
    amount,
    currency,
    transactionId,
    "card",
    null,
  ]);

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key);
    insert into auth.users (id) values ('${OWNER}'), ('${OTHER}');
    create function auth.role() returns text language sql stable as $$select current_setting('test.role', true)$$;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('test.uid', true), '')::uuid
    $$;
    create table public.coins (
      user_id uuid primary key,
      balance integer not null default 0 check (balance >= 0),
      updated_at timestamptz default now()
    );
    create table public.coin_transactions (
      id uuid primary key default gen_random_uuid(),
      user_id uuid,
      transaction_type text,
      amount integer,
      description text,
      reference text,
      metadata jsonb default '{}'::jsonb,
      created_at timestamptz default now()
    );
    create function public.ensure_coin_wallet(target_user uuid) returns void
      language sql security definer as $$
        insert into public.coins(user_id) values (target_user) on conflict do nothing
      $$;
    grant usage on schema public, auth to anon, authenticated, service_role;
    grant select, insert, update, delete on public.coins, public.coin_transactions
      to anon, authenticated, service_role;
    select set_config('test.role','service_role',false);
  `);

  await db.exec(
    readFileSync(
      new URL("../../supabase/migrations/202611200001_coin_purchase_records.sql", import.meta.url),
      "utf8"
    )
  );

  /* ------------------------------------------------------------------ */
  console.log("1. a purchase is opened by the server, once");
  /* ------------------------------------------------------------------ */
  {
    const created = await begin(OWNER, "whisper_owner_open_1000", 1000, 1000000);
    assert.equal(created.user_id, OWNER);
    assert.equal(created.coins, 1000);
    assert.equal(Number(created.amount_minor_units), 1000000);
    assert.equal(created.status, "pending");
    assert.equal(created.credited_at, null);

    /* Same reference, same owner: idempotent, no second row. */
    const again = await begin(OWNER, "whisper_owner_open_1000", 1000, 1000000);
    assert.equal(again.id, created.id);
    assert.equal((await one("select count(*)::int as n from coin_purchases")).n, 1);

    /* Same reference, different owner: refused outright. */
    await assert.rejects(begin(OTHER, "whisper_owner_open_1000", 1000, 1000000), /another account/);

    /* Absurd quantities and amounts never reach a row. */
    await assert.rejects(begin(OWNER, "bad-1", 0, 1000), /Invalid coin amount/);
    await assert.rejects(begin(OWNER, "bad-2", 1000001, 1000), /Invalid coin amount/);
    await assert.rejects(begin(OWNER, "bad-3", 1000, 0), /Invalid amount/);
    await assert.rejects(begin(OWNER, "bad-4", 1000, 1000, "naira"), /Invalid currency/);
    await assert.rejects(begin(OWNER, "bad ref!", 1000, 1000000), /Invalid payment reference/);
    console.log("  ok   pending record created once, never re-owned, inputs bounded");
  }

  /* ------------------------------------------------------------------ */
  console.log("2. fulfilment: exact amount and currency, exact quantity");
  /* ------------------------------------------------------------------ */
  {
    await begin(OWNER, "whisper_owner_pay_2000", 2000, 2000000);

    await assert.rejects(fulfill("whisper_owner_pay_2000", 1999999), /Amount mismatch/);
    await assert.rejects(fulfill("whisper_owner_pay_2000", 2000000, "USD"), /Currency mismatch/);
    await assert.rejects(fulfill("no_such_reference", 2000000), /Unknown purchase reference/);
    assert.equal(
      (await one("select count(*)::int as n from coin_transactions")).n,
      0,
      "a refused fulfilment writes nothing"
    );

    const paid = await fulfill("whisper_owner_pay_2000", 2000000, "NGN", 4242);
    assert.equal(paid.purchase_user_id, OWNER);
    assert.equal(Number(paid.purchased_coins), 2000);
    assert.equal(Number(paid.wallet_balance), 2000);
    assert.equal(paid.already_credited, false);

    const row = await one("select * from coin_purchases where reference=$1", ["whisper_owner_pay_2000"]);
    assert.equal(row.status, "credited");
    assert.ok(row.credited_at);
    assert.equal(Number(row.provider_transaction_id), 4242);

    const ledger = await one(
      "select * from coin_transactions where reference=$1 and transaction_type='purchase'",
      ["whisper_owner_pay_2000"]
    );
    assert.equal(Number(ledger.amount), 2000);
    assert.equal(ledger.user_id, OWNER);
    assert.equal(row.credited_transaction_id, ledger.id, "the purchase points at its own ledger row");
    console.log("  ok   amount/currency are enforced against the recorded price; credit + completion together");
  }

  /* ------------------------------------------------------------------ */
  console.log("3. replay is a no-op, whichever path replays");
  /* ------------------------------------------------------------------ */
  {
    const replay = await fulfill("whisper_owner_pay_2000", 2000000);
    assert.equal(replay.already_credited, true);
    assert.equal(Number(replay.wallet_balance), 2000);
    assert.equal(
      (await one("select count(*)::int as n from coin_transactions where reference=$1", [
        "whisper_owner_pay_2000",
      ])).n,
      1
    );

    /* The legacy entry point shares the guard: this reference is already
       credited, so the old path returns the balance and writes nothing. */
    const legacyReplay = await one("select credit_verified_payment($1,$2,$3,$4,$5) as balance", [
      OWNER,
      "whisper_owner_pay_2000",
      "NGN",
      2000000,
      2000,
    ]);
    assert.equal(Number(legacyReplay.balance), 2000);
    assert.equal((await one("select balance from coins where user_id=$1", [OWNER])).balance, 2000);

    /* And the other direction: a reference credited by the legacy path cannot
       then be fulfilled through the purchase path. */
    await begin(OWNER, "whisper_owner_legacy_first", 1000, 1000000);
    await one("select credit_verified_payment($1,$2,$3,$4,$5) as balance", [
      OWNER,
      "whisper_owner_legacy_first",
      "NGN",
      1000000,
      1000,
    ]);
    const afterLegacy = await fulfill("whisper_owner_legacy_first", 1000000);
    assert.equal(afterLegacy.already_credited, true);
    assert.equal((await one("select balance from coins where user_id=$1", [OWNER])).balance, 3000);
    assert.equal(
      (await one("select count(*)::int as n from coin_transactions where reference=$1", [
        "whisper_owner_legacy_first",
      ])).n,
      1
    );
    console.log("  ok   one reference, one ledger row, across both settlement paths");
  }

  /* ------------------------------------------------------------------ */
  console.log("4. a failed charge can still settle later");
  /* ------------------------------------------------------------------ */
  {
    await begin(OWNER, "whisper_owner_retry", 1500, 1500000);
    const marked = await db.query("select mark_coin_purchase_failed($1,$2) as done", [
      "whisper_owner_retry",
      "declined",
    ]);
    assert.equal(marked.rows[0].done, true);
    assert.equal(
      (await one("select status from coin_purchases where reference=$1", ["whisper_owner_retry"])).status,
      "failed"
    );

    const late = await fulfill("whisper_owner_retry", 1500000);
    assert.equal(late.already_credited, false);
    assert.equal(Number(late.wallet_balance), 4500);
    assert.equal(
      (await one("select status from coin_purchases where reference=$1", ["whisper_owner_retry"])).status,
      "credited"
    );
    console.log("  ok   a delayed success after a failure credits the buyer's money");
  }

  /* ------------------------------------------------------------------ */
  console.log("5. atomicity: a ledger failure rolls back the balance AND the completion");
  /* ------------------------------------------------------------------ */
  {
    await begin(OWNER, "whisper_owner_atomic", 1000, 1000000);
    await db.exec(`
      create function reject_ledger() returns trigger language plpgsql as $$
      begin raise exception 'test ledger unavailable'; end $$;
      create trigger reject_ledger before insert on coin_transactions
        for each row execute function reject_ledger();
    `);
    await assert.rejects(fulfill("whisper_owner_atomic", 1000000), /test ledger unavailable/);

    const row = await one("select * from coin_purchases where reference=$1", ["whisper_owner_atomic"]);
    assert.equal(row.status, "pending", "the purchase is not marked credited when the credit rolled back");
    assert.ok(!row.credited_at);
    assert.equal((await one("select balance from coins where user_id=$1", [OWNER])).balance, 4500);

    await db.exec("drop trigger reject_ledger on coin_transactions");
    const retried = await fulfill("whisper_owner_atomic", 1000000);
    assert.equal(retried.already_credited, false);
    assert.equal(Number(retried.wallet_balance), 5500);
    assert.equal(
      (await one("select count(*)::int as n from coin_transactions where reference=$1", [
        "whisper_owner_atomic",
      ])).n,
      1
    );
    console.log("  ok   balance, ledger and completion commit or roll back together");
  }

  /* ------------------------------------------------------------------ */
  console.log("6. clients can neither execute nor write, and see only their own rows");
  /* ------------------------------------------------------------------ */
  {
    for (const role of ["anon", "authenticated"]) {
      await asRole(role);
      await assert.rejects(
        db.query("select * from begin_coin_purchase($1,$2,$3,$4,$5,$6,$7)", [
          OTHER,
          "client_open",
          1000,
          1000000,
          "NGN",
          "ngn",
          null,
        ]),
        /permission denied/,
        `${role} cannot open a purchase`
      );
      await assert.rejects(
        db.query("select * from fulfill_coin_purchase($1,$2,$3)", ["whisper_owner_atomic", 1000000, "NGN"]),
        /permission denied/,
        `${role} cannot fulfil a purchase`
      );
      await assert.rejects(
        db.query("select credit_verified_payment($1,$2,$3,$4,$5)", [OTHER, "mint", "NGN", 1000, 1000]),
        /permission denied/,
        `${role} cannot mint coins`
      );
      await assert.rejects(
        db.exec("update coin_purchases set status='credited', credited_at=now()"),
        /permission denied/,
        `${role} cannot mark a purchase credited`
      );
      await assert.rejects(
        db.query(
          "insert into coin_purchases(reference,user_id,coins,amount_minor_units,currency) values('client_row',$1,1000,1000000,'NGN')",
          [OTHER]
        ),
        /permission denied|invalid input syntax|violates foreign key/,
        `${role} cannot insert a purchase`
      );
      await resetRole();
    }

    /* RLS: a signed-in user reads their own purchases only. Give the other
       account a row first, so the policy has something to hide. */
    await asService();
    await begin(OTHER, "whisper_other_visible", 1000, 1000000);
    await db.exec(`select set_config('test.uid','${OWNER}',false)`);
    await asRole("authenticated");
    const visible = await rows("select distinct user_id from coin_purchases");
    assert.deepEqual(visible.map((row) => row.user_id), [OWNER]);
    await resetRole();
    await db.exec(`select set_config('test.uid','',false)`);
    await asService();

    /* And even with the right role claim, a direct service call is audit-only:
       the function itself refuses a non-service JWT. */
    await db.exec(`select set_config('test.role','authenticated',false)`);
    await assert.rejects(
      db.query("select * from fulfill_coin_purchase($1,$2,$3)", ["whisper_owner_atomic", 1000000, "NGN"]),
      /Not authorized/
    );
    await asService();
    console.log("  ok   service-role-only functions, no client writes, RLS scopes reads");
  }

  /* ------------------------------------------------------------------ */
  console.log("7. reconciliation returns both sides of the join");
  /* ------------------------------------------------------------------ */
  {
    await begin(OWNER, "whisper_owner_never_paid", 2000, 2000000);
    const report = await rows(
      "select * from coin_payment_reconciliation(now() - interval '1 day', now() + interval '1 day')"
    );
    const credited = report.find((row) => row.payment_reference === "whisper_owner_pay_2000");
    const unpaid = report.find((row) => row.payment_reference === "whisper_owner_never_paid");
    assert.ok(credited.credit_user_id, "a credited purchase carries its ledger row");
    assert.equal(Number(credited.credit_coins), 2000);
    assert.equal(unpaid.credit_user_id, null, "a purchase with no credit has no credit side");
    assert.equal(unpaid.purchase_status, "pending");
    assert.equal(Number(unpaid.purchase_coins), 2000);
    console.log("  ok   a paid-looking purchase with no credit is visible to the report");
  }

  /* A client cannot read the reconciliation function either. */
  await asRole("authenticated");
  await assert.rejects(
    db.query("select * from coin_payment_reconciliation(now() - interval '1 day', now())"),
    /permission denied/
  );
  await resetRole();
  await asService();

  console.log(
    "\nPASS real SQL purchase records: creation, price lock, exact-once fulfilment, " +
      "cross-path replay, delayed success, atomic rollback, service-role-only access, RLS and reconciliation."
  );
} finally {
  await db.close();
}
