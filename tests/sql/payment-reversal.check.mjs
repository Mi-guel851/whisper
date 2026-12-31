/**
 * Refund reversal (202612310009), executed against a real Postgres (PGlite).
 *
 * Proven here, in SQL rather than a mock:
 *   * a credited purchase refunded in part claws back exactly the
 *     proportional share, cumulatively across partial refunds;
 *   * the same refund key replayed (webhook redelivery) debits nothing more;
 *   * a full refund reverses the purchase, and a redelivered success
 *     (fulfil replay) is refused instead of re-crediting;
 *   * a refund that arrives BEFORE the credit tombstones the reference, and
 *     the late credit lands net of the clawback — no ordering resurrects
 *     refunded coins;
 *   * coins already spent claw back into a bounded negative balance (debt),
 *     not a failed debit;
 *   * a legacy credit (no purchase row) reverses from its ledger row;
 *   * a refund for a reference nobody paid is tombstoned, crediting nothing;
 *   * currency mismatch is refused;
 *   * clients cannot execute reverse_coin_purchase or write the refund
 *     ledger, and cannot write balances/ledger rows (restated revokes).
 *
 * Run: node tests/sql/payment-reversal.check.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const OWNER = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const asService = () => db.exec(`select set_config('test.role','service_role',false)`);

const begin = (owner, reference, coins, amount) =>
  one(`select * from begin_coin_purchase($1,$2,$3,$4,'NGN','ngn','whisper.anonymous.app@gmail.com')`,
    [owner, reference, coins, amount]);
const fulfill = (reference, amount) =>
  one(`select * from fulfill_coin_purchase($1,$2,'NGN',null,'card',null)`, [reference, amount]);
const reverse = (reference, key, amount, currency = "NGN") =>
  one(`select * from reverse_coin_purchase($1,$2,$3,$4,'test refund')`,
    [reference, key, amount, currency]);
const balance = async (user = OWNER) =>
  (await one("select coalesce((select balance from coins where user_id=$1),0) as b", [user])).b;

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

  for (const file of [
    "202611200001_coin_purchase_records.sql",
    "202611230001_payment_provider_fees.sql",
    "202612310009_coin_purchase_reversals.sql",
  ]) {
    await db.exec(readFileSync(new URL(`../../supabase/migrations/${file}`, import.meta.url), "utf8"));
  }
  await asService();

  console.log("1. partial refunds claw back proportionally, cumulatively");
  {
    await begin(OWNER, "whisper_rev_partial_1000", 1000, 1_000_000);
    const credited = await fulfill("whisper_rev_partial_1000", 1_000_000);
    assert.equal(credited.wallet_balance, 1000);

    /* ₦2,500 of ₦10,000 back → 250 of 1000 coins. */
    const first = await reverse("whisper_rev_partial_1000", "refund:rf_1", 250_000);
    assert.equal(first.coins_clawed, 250);
    assert.equal(first.wallet_balance, 750);
    assert.equal(first.already_processed, false);
    let row = await one("select status, reversed_coins from coin_purchases where reference='whisper_rev_partial_1000'");
    assert.equal(row.status, "partially_refunded");
    assert.equal(row.reversed_coins, 250);

    /* Replay of the same refund debits nothing. */
    const replay = await reverse("whisper_rev_partial_1000", "refund:rf_1", 250_000);
    assert.equal(replay.already_processed, true);
    assert.equal(replay.coins_clawed, 250);
    assert.equal(await balance(), 750);

    /* The remaining ₦7,500 → the other 750 coins; purchase fully reversed. */
    const rest = await reverse("whisper_rev_partial_1000", "refund:rf_2", 750_000);
    assert.equal(rest.coins_clawed, 750);
    assert.equal(rest.wallet_balance, 0);
    row = await one("select status, reversed_coins, reversed_at from coin_purchases where reference='whisper_rev_partial_1000'");
    assert.equal(row.status, "reversed");
    assert.equal(row.reversed_coins, 1000);
    assert.ok(row.reversed_at);

    /* A redelivered charge.success after the refund is refused, not re-credited. */
    await assert.rejects(() => fulfill("whisper_rev_partial_1000", 1_000_000), /Payment reversed/);
    assert.equal(await balance(), 0);
    console.log("   ok   250 + 750 clawed exactly, replay free, success replay refused");
  }

  console.log("2. a refund before the credit nets the late credit to zero");
  {
    await begin(OWNER, "whisper_rev_early_500", 500, 500_000);
    const early = await reverse("whisper_rev_early_500", "refund:rf_early", 500_000);
    assert.equal(early.was_credited, false);
    assert.equal(early.coins_clawed, 0);
    assert.equal(await balance(), 0);

    /* The paid charge settles late (webhook ordering): credit + clawback in
       one transaction, ending reversed with a zero net. */
    const late = await fulfill("whisper_rev_early_500", 500_000);
    assert.equal(late.wallet_balance, 0);
    assert.equal(await balance(), 0);
    const row = await one("select status, reversed_coins from coin_purchases where reference='whisper_rev_early_500'");
    assert.equal(row.status, "reversed");
    assert.equal(row.reversed_coins, 500);
    console.log("   ok   tombstone first, late credit netted, status reversed");
  }

  console.log("3. spent coins claw back into a bounded debt");
  {
    await begin(OWNER, "whisper_rev_spent_1000", 1000, 1_000_000);
    await fulfill("whisper_rev_spent_1000", 1_000_000);
    assert.equal(await balance(), 1000);
    /* Spend everything, then refund: the debit must not fail or be forgiven. */
    await db.query("update coins set balance = 0 where user_id = $1", [OWNER]);
    const claw = await reverse("whisper_rev_spent_1000", "refund:rf_spent", 1_000_000);
    assert.equal(claw.coins_clawed, 1000);
    assert.equal(claw.wallet_balance, -1000);
    console.log("   ok   balance -1000: the next credit repays it");
  }

  console.log("4. a legacy credit with no purchase row reverses from its ledger");
  {
    await db.query(
      `insert into coins (user_id, balance) values ($1, 800)
       on conflict (user_id) do update set balance = 800`, [OTHER]);
    await db.query(
      `insert into coin_transactions (user_id, transaction_type, amount, description, reference, metadata)
       values ($1, 'purchase', 800, 'NGN coin purchase', 'whisper_legacy_800',
               jsonb_build_object('amount_minor_units', 800000, 'currency', 'NGN'))`, [OTHER]);
    const claw = await reverse("whisper_legacy_800", "refund:rf_legacy", 800_000);
    assert.equal(claw.purchase_user_id, OTHER);
    assert.equal(claw.coins_clawed, 800);
    assert.equal(await balance(OTHER), 0);
    console.log("   ok   legacy 800 clawed from the ledger owner");
  }

  console.log("5. unknown reference tombstones; currency mismatch refused");
  {
    const unknown = await reverse("whisper_never_paid_1", "refund:rf_unknown", 100_000);
    assert.equal(unknown.was_credited, false);
    assert.equal(unknown.coins_clawed, 0);
    await assert.rejects(
      () => reverse("whisper_rev_spent_1000", "refund:rf_fx", 100_000, "USD"),
      /Currency mismatch/);
    console.log("   ok   tombstone recorded, USD refund against NGN purchase refused");
  }

  console.log("6. clients cannot claw back, mint, or write money tables");
  {
    await db.exec(`set role authenticated; select set_config('test.role','authenticated',false);
                   select set_config('test.uid','${OWNER}',false)`);
    await assert.rejects(
      () => reverse("whisper_rev_spent_1000", "refund:rf_evil", 1_000_000),
      /permission denied|Not authorized/i);
    await assert.rejects(
      () => db.query(`insert into coin_purchase_refunds (refund_key, payment_reference, amount_minor_units)
                      values ('refund:evil','whisper_rev_spent_1000',1)`),
      /permission denied/i);
    await assert.rejects(
      () => db.query(`update coins set balance = 999999 where user_id = $1`, [OWNER]),
      /permission denied/i);
    await assert.rejects(
      () => db.query(`insert into coin_transactions (user_id, transaction_type, amount, reference)
                      values ($1,'purchase',999999,'whisper_evil_mint')`, [OWNER]),
      /permission denied/i);
    await db.exec("reset role");
    await asService();
    assert.equal(await balance(), -1000);
    console.log("   ok   authenticated role is read-only on money, cannot execute reversal");
  }

  console.log("\nPAYMENT REVERSAL SQL PASSED");
} finally {
  await db.close();
}
