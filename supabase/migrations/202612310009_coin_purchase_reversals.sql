-- ===========================================================================
-- COIN PURCHASE REVERSALS — a refunded payment must not keep its coins
--
-- THE HOLE THIS CLOSES
--
-- Settlement credited coins on charge.success and then never looked back.
-- refund.processed was acked and ignored; charge.reversed merely closed a
-- PENDING purchase record. A buyer could pay, receive coins, spend or
-- transfer them, refund the charge, and keep both the money and everything
-- the coins bought. The same replay that makes crediting safe made it
-- worse: a charge.success redelivered after a refund would happily credit
-- again if the first credit had not landed.
--
-- WHAT THIS ADDS
--
--   public.coin_purchase_refunds — one row per processed refund, keyed by
--     the provider refund reference. This is the idempotency ledger for
--     clawbacks and the tombstone that makes a refund-before-credit safe.
--   public.reverse_coin_purchase(reference, refund_key, amount, currency)
--     — service-role only. Claws back the proportional share of the
--     purchase the refund paid for, cumulatively across partial refunds,
--     exactly once per refund key. The debit may take the balance negative
--     when the coins were already spent: a debt the next credit repays,
--     not a write-off the refunding buyer profits from.
--   coin_credit_once becomes refund-aware: a credit that lands after a
--     refund tombstone is net of the clawback in the same transaction, so
--     no ordering of webhook deliveries can resurrect refunded coins.
--   fulfill_coin_purchase / _with_fees refuse a fully reversed purchase
--     and record partially_refunded / reversed status truthfully.
--   mark_coin_purchase_failed can no longer overwrite a reversal.
--
-- FALLBACK SAFETY
--
-- Idempotent and additive: new table, new columns with defaults, function
-- replacements with identical signatures. Until it is applied, purchases
-- settle exactly as before (payment_settlement_ready deliberately does NOT
-- require the reversal function, so checkout never blocks on this
-- migration); only refund webhooks answer 503 and are retried by Paystack
-- until the operator applies it. Apply in order after 202612310008.
--
-- ROLLBACK
--   Drop reverse_coin_purchase and coin_purchase_refunds and restore the
--   202611200001/202611230001 function bodies. Balances already clawed back
--   stay clawed back — rolling back must not re-mint refunded coins.
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Purchase rows learn about refunds; balances may carry a bounded debt
-- ---------------------------------------------------------------------------

alter table public.coin_purchases
  add column if not exists refunded_amount_minor_units bigint not null default 0,
  add column if not exists reversed_coins integer not null default 0,
  add column if not exists reversed_at timestamptz;

do $$
begin
  if to_regclass('public.coin_purchases') is not null then
    alter table public.coin_purchases
      drop constraint if exists coin_purchases_status;
    alter table public.coin_purchases
      add constraint coin_purchases_status
      check (status in ('pending', 'credited', 'failed', 'abandoned',
                        'partially_refunded', 'reversed'));
    alter table public.coin_purchases
      drop constraint if exists coin_purchases_credited_shape;
    /* credited_at is set exactly when coins were delivered. A purchase
       reversed BEFORE its credit lands has status 'reversed' with no
       credited_at yet; the late credit stamps it while staying reversed. */
    alter table public.coin_purchases
      add constraint coin_purchases_credited_shape
      check (
        (status = 'credited' and credited_at is not null)
        or (status in ('pending', 'failed', 'abandoned') and credited_at is null)
        or (status in ('partially_refunded', 'reversed'))
      );
    alter table public.coin_purchases
      drop constraint if exists coin_purchases_refund_shape;
    alter table public.coin_purchases
      add constraint coin_purchases_refund_shape
      check (refunded_amount_minor_units >= 0
             and reversed_coins >= 0
             and reversed_coins <= coins);
  end if;

  if to_regclass('public.coins') is not null then
    /* The old floor (balance >= 0) made a spent-then-refunded purchase
       un-clawbackable: the debit itself was rejected. The new floor is a
       bounded debt — deep enough for several reversed maximum purchases,
       shallow enough that a bug cannot write an absurd balance. */
    alter table public.coins drop constraint if exists coins_balance_check;
    if not exists (
      select 1 from pg_constraint
      where conname = 'coins_balance_floor'
        and conrelid = 'public.coins'::regclass
    ) then
      alter table public.coins
        add constraint coins_balance_floor check (balance >= -10000000);
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. The refund ledger (idempotency + tombstones)
-- ---------------------------------------------------------------------------

create table if not exists public.coin_purchase_refunds (
  id uuid primary key default gen_random_uuid(),
  refund_key text not null unique,
  payment_reference text not null,
  user_id uuid references auth.users(id) on delete set null,
  amount_minor_units bigint not null check (amount_minor_units > 0),
  currency text not null default 'NGN',
  coins_clawed integer not null default 0 check (coins_clawed >= 0),
  reason text,
  created_at timestamptz not null default now(),
  constraint coin_purchase_refunds_key_format
    check (refund_key ~ '^[A-Za-z0-9:_-]{1,200}$'),
  constraint coin_purchase_refunds_reference_format
    check (payment_reference ~ '^[A-Za-z0-9_-]{1,200}$')
);

create index if not exists coin_purchase_refunds_reference_idx
  on public.coin_purchase_refunds (payment_reference, created_at);

alter table public.coin_purchase_refunds enable row level security;
revoke insert, update, delete on table public.coin_purchase_refunds
  from public, anon, authenticated;
revoke select on table public.coin_purchase_refunds from public, anon, authenticated;
grant all on table public.coin_purchase_refunds to service_role;

comment on table public.coin_purchase_refunds is
  'Processed Paystack refunds against coin purchases (202612310009). One row per refund key: the idempotency ledger for coin clawbacks and the tombstone that nets a late credit against an earlier refund. Service-role only.';

-- ---------------------------------------------------------------------------
-- 3. coin_credit_once, refund-aware
--
-- Identical contract to 202611200001, plus: when refund tombstones already
-- exist for the reference, the proportional clawback is debited in the
-- same transaction and attributed to those refund rows, so the cumulative
-- accounting reverse_coin_purchase relies on stays exact.
-- ---------------------------------------------------------------------------

create or replace function public.coin_credit_once(
  target_user uuid,
  payment_reference text,
  currency_code text,
  amount_minor_units bigint,
  coin_amount integer
)
returns table (wallet_balance integer, already_credited boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
  v_amount bigint := coalesce(amount_minor_units, 0);
  v_refunded bigint := 0;
  v_clawed_before integer := 0;
  v_claw integer := 0;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  if target_user is null then
    raise exception 'target_user required' using errcode = '22023';
  end if;
  if payment_reference is null
     or payment_reference !~ '^[a-zA-Z0-9_-]{1,200}$' then
    raise exception 'Invalid payment reference' using errcode = '22023';
  end if;
  if coin_amount is null or coin_amount <= 0 or coin_amount > 1000000 then
    raise exception 'Invalid coin amount' using errcode = '22023';
  end if;
  if v_amount <= 0 or v_amount > 1000000000000 then
    raise exception 'Invalid amount' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(payment_reference, 0));

  if exists (
    select 1 from public.coin_transactions t
    where t.reference = payment_reference
      and t.transaction_type = 'purchase'
      and t.user_id <> target_user
  ) then
    raise exception 'Payment reference belongs to another account' using errcode = '42501';
  end if;

  -- Replay guard: the reference credits at most one purchase row, ever.
  -- A replay after a reversal returns the (clawed-back) balance and writes
  -- nothing: refunded coins are never resurrected by a redelivery.
  if exists (
    select 1 from public.coin_transactions
    where reference = payment_reference
      and transaction_type = 'purchase'
  ) then
    select c.balance into v_balance from public.coins c where c.user_id = target_user;
    return query select coalesce(v_balance, 0), true;
    return;
  end if;

  perform public.ensure_coin_wallet(target_user);

  update public.coins
     set balance = balance + coin_amount, updated_at = now()
   where user_id = target_user
  returning balance into v_balance;

  if v_balance is null then
    raise exception 'Wallet not found' using errcode = 'P0002';
  end if;

  insert into public.coin_transactions (user_id, transaction_type, amount, description, reference, metadata)
  values (
    target_user, 'purchase', coin_amount,
    left(coalesce(nullif(btrim(currency_code), ''), 'NGN') || ' coin purchase', 200),
    payment_reference,
    jsonb_build_object(
      'amount_minor_units', v_amount,
      'currency', upper(left(coalesce(currency_code, 'NGN'), 3))
    )
  );

  /* Refund tombstones that beat the credit here: net them out now, in the
     same transaction, proportional to the refunded share of the price. */
  select coalesce(sum(r.amount_minor_units), 0), coalesce(sum(r.coins_clawed), 0)
    into v_refunded, v_clawed_before
  from public.coin_purchase_refunds r
  where r.payment_reference = coin_credit_once.payment_reference;

  if v_refunded > 0 then
    v_claw := greatest(0,
      floor(coin_amount::numeric * least(v_refunded, v_amount) / v_amount)::integer
      - v_clawed_before);
    if v_claw > 0 then
      update public.coins
         set balance = balance - v_claw, updated_at = now()
       where user_id = target_user
      returning balance into v_balance;

      insert into public.coin_transactions (user_id, transaction_type, amount, description, reference, metadata)
      values (
        target_user, 'spend', -v_claw,
        'Coin purchase refund reversal',
        payment_reference,
        jsonb_build_object(
          'source', 'paystack_refund',
          'refunded_amount_minor_units', v_refunded,
          'currency', upper(left(coalesce(currency_code, 'NGN'), 3))
        )
      );

      /* Attribute the clawback to the tombstone rows so a later partial
         refund computes its delta from an exact cumulative total. */
      update public.coin_purchase_refunds r
         set coins_clawed = r.coins_clawed + v_claw,
             user_id = coalesce(r.user_id, target_user)
       where r.id = (
         select r2.id from public.coin_purchase_refunds r2
         where r2.payment_reference = coin_credit_once.payment_reference
         order by r2.created_at, r2.id
         limit 1
       );
    end if;
  end if;

  return query select v_balance, false;
end;
$$;

revoke all on function public.coin_credit_once(uuid, text, text, bigint, integer)
  from public, anon, authenticated;
grant execute on function public.coin_credit_once(uuid, text, text, bigint, integer)
  to service_role;

-- ---------------------------------------------------------------------------
-- 4. reverse_coin_purchase — the clawback
-- ---------------------------------------------------------------------------

create or replace function public.reverse_coin_purchase(
  p_reference text,
  p_refund_key text,
  p_refund_amount_minor_units bigint,
  p_currency text default 'NGN',
  p_reason text default null
)
returns table (
  purchase_user_id uuid,
  coins_clawed integer,
  wallet_balance integer,
  already_processed boolean,
  was_credited boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.coin_purchases;
  v_credit public.coin_transactions;
  v_existing public.coin_purchase_refunds;
  v_owner uuid;
  v_coins integer := 0;
  v_principal bigint := 0;
  v_credited boolean := false;
  v_refunded_before bigint := 0;
  v_clawed_before integer := 0;
  v_target integer := 0;
  v_claw integer := 0;
  v_balance integer;
  v_currency text := upper(btrim(coalesce(nullif(btrim(p_currency), ''), 'NGN')));
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_reference is null or p_reference !~ '^[A-Za-z0-9_-]{1,200}$' then
    raise exception 'Invalid payment reference' using errcode = '22023';
  end if;
  if p_refund_key is null or p_refund_key !~ '^[A-Za-z0-9:_-]{1,200}$' then
    raise exception 'Invalid refund key' using errcode = '22023';
  end if;
  if p_refund_amount_minor_units is null
     or p_refund_amount_minor_units <= 0
     or p_refund_amount_minor_units > 1000000000000 then
    raise exception 'Invalid refund amount' using errcode = '22023';
  end if;

  /* Serialize on the reference (the same lock crediting takes) and on the
     refund key, so a refund racing a credit, or its own redelivery, queues
     instead of interleaving. */
  perform pg_advisory_xact_lock(hashtextextended(p_reference, 0));
  perform pg_advisory_xact_lock(hashtextextended('refund:' || p_refund_key, 0));

  select * into v_row from public.coin_purchases
   where reference = p_reference for update;
  select * into v_credit from public.coin_transactions
   where reference = p_reference and transaction_type = 'purchase'
   limit 1;

  v_owner := coalesce(v_row.user_id, v_credit.user_id);
  v_coins := coalesce(v_row.coins, v_credit.amount, 0);
  v_principal := coalesce(
    v_row.amount_minor_units,
    nullif((v_credit.metadata ->> 'amount_minor_units')::bigint, 0),
    p_refund_amount_minor_units
  );
  v_credited := v_row.credited_at is not null or v_credit.id is not null;

  if v_row.id is not null and v_row.currency <> v_currency then
    raise exception 'Currency mismatch' using errcode = '22000';
  end if;
  if v_row.id is null and v_currency <> 'NGN' then
    raise exception 'Currency mismatch' using errcode = '22000';
  end if;

  /* Replay of this exact refund: report what it did, debit nothing. */
  select * into v_existing from public.coin_purchase_refunds
   where refund_key = p_refund_key;
  if v_existing.id is not null then
    if v_owner is not null then
      select c.balance into v_balance from public.coins c where c.user_id = v_owner;
    end if;
    return query select v_owner, v_existing.coins_clawed, v_balance, true, v_credited;
    return;
  end if;

  select coalesce(sum(r.amount_minor_units), 0), coalesce(sum(r.coins_clawed), 0)
    into v_refunded_before, v_clawed_before
  from public.coin_purchase_refunds r
  where r.payment_reference = p_reference;

  if v_credited and v_coins > 0 and v_principal > 0 then
    v_target := floor(
      v_coins::numeric
      * least(v_refunded_before + p_refund_amount_minor_units, v_principal)
      / v_principal
    )::integer;
    v_claw := greatest(0, v_target - v_clawed_before);
  end if;

  if v_claw > 0 and v_owner is not null then
    perform public.ensure_coin_wallet(v_owner);
    update public.coins
       set balance = balance - v_claw, updated_at = now()
     where user_id = v_owner
    returning balance into v_balance;

    insert into public.coin_transactions (user_id, transaction_type, amount, description, reference, metadata)
    values (
      v_owner, 'spend', -v_claw,
      'Coin purchase refund reversal',
      p_reference,
      jsonb_build_object(
        'source', 'paystack_refund',
        'refund_key', p_refund_key,
        'refund_amount_minor_units', p_refund_amount_minor_units,
        'currency', v_currency
      )
    );
  elsif v_owner is not null then
    select c.balance into v_balance from public.coins c where c.user_id = v_owner;
  end if;

  insert into public.coin_purchase_refunds (
    refund_key, payment_reference, user_id, amount_minor_units,
    currency, coins_clawed, reason
  ) values (
    p_refund_key, p_reference, v_owner, p_refund_amount_minor_units,
    v_currency, v_claw, left(coalesce(p_reason, 'refund processed'), 200)
  );

  if v_row.id is not null then
    update public.coin_purchases
       set refunded_amount_minor_units =
             v_refunded_before + p_refund_amount_minor_units,
           reversed_coins = v_clawed_before + v_claw,
           status = case
             when v_clawed_before + v_claw >= v_row.coins and v_coins > 0
               then 'reversed'
             when v_credited and v_clawed_before + v_claw > 0
               then 'partially_refunded'
             when not v_credited
                  and v_refunded_before + p_refund_amount_minor_units >= v_row.amount_minor_units
               then 'reversed'
             else status
           end,
           reversed_at = case
             when v_clawed_before + v_claw >= v_row.coins and v_coins > 0
               then coalesce(reversed_at, now())
             else reversed_at
           end,
           updated_at = now()
     where id = v_row.id;
  end if;

  return query select v_owner, v_claw, v_balance, false, v_credited;
end;
$$;

revoke all on function public.reverse_coin_purchase(text, text, bigint, text, text)
  from public, anon, authenticated;
grant execute on function public.reverse_coin_purchase(text, text, bigint, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 5. Fulfilment refuses reversed purchases and records refund status
--    (bodies from 202611200001 / 202611230001, plus the reversal guard
--    and the refund-aware completion status)
-- ---------------------------------------------------------------------------

create or replace function public.fulfill_coin_purchase(
  p_reference text,
  p_provider_amount_minor_units bigint,
  p_provider_currency text,
  p_provider_transaction_id bigint default null,
  p_provider_channel text default null,
  p_provider_paid_at timestamptz default null
)
returns table (
  purchase_user_id uuid,
  purchased_coins integer,
  wallet_balance integer,
  already_credited boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.coin_purchases;
  v_credit record;
  v_tx_id uuid;
  v_refunded bigint := 0;
  v_target integer := 0;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_reference is null or p_reference !~ '^[A-Za-z0-9_-]{1,200}$' then
    raise exception 'Invalid payment reference' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_reference, 0));

  select * into v_row from public.coin_purchases where reference = p_reference for update;
  if v_row.id is null then
    raise exception 'Unknown purchase reference' using errcode = 'P0002';
  end if;

  if v_row.currency <> upper(btrim(coalesce(p_provider_currency, ''))) then
    raise exception 'Currency mismatch' using errcode = '22000';
  end if;

  if v_row.amount_minor_units <> coalesce(p_provider_amount_minor_units, -1) then
    raise exception 'Amount mismatch' using errcode = '22000';
  end if;

  /* Fully reversed after crediting: a redelivered success must not report
     a live purchase. (Reversed BEFORE crediting falls through: the credit
     lands net of the tombstone via coin_credit_once.) */
  if v_row.status = 'reversed' and v_row.credited_at is not null then
    raise exception 'Payment reversed' using errcode = '22000';
  end if;

  if v_row.credited_at is not null then
    select c.balance into wallet_balance from public.coins c where c.user_id = v_row.user_id;
    purchase_user_id := v_row.user_id;
    purchased_coins := v_row.coins;
    wallet_balance := coalesce(wallet_balance, 0);
    already_credited := true;
    return next;
    return;
  end if;

  select * into v_credit
  from public.coin_credit_once(
    v_row.user_id, p_reference, v_row.currency, v_row.amount_minor_units, v_row.coins
  );

  select t.id into v_tx_id
  from public.coin_transactions t
  where t.reference = p_reference and t.transaction_type = 'purchase'
  limit 1;

  select coalesce(sum(r.amount_minor_units), 0) into v_refunded
  from public.coin_purchase_refunds r
  where r.payment_reference = p_reference;
  v_target := floor(
    v_row.coins::numeric * least(v_refunded, v_row.amount_minor_units)
    / v_row.amount_minor_units
  )::integer;

  update public.coin_purchases
     set status = case
           when v_target >= v_row.coins then 'reversed'
           when v_target > 0 then 'partially_refunded'
           else 'credited'
         end,
         credited_at = now(),
         credited_transaction_id = v_tx_id,
         refunded_amount_minor_units = v_refunded,
         reversed_coins = v_target,
         reversed_at = case when v_target >= v_row.coins
                            then coalesce(reversed_at, now()) else reversed_at end,
         provider_transaction_id = coalesce(p_provider_transaction_id, coin_purchases.provider_transaction_id),
         provider_channel = coalesce(left(nullif(btrim(p_provider_channel), ''), 40), coin_purchases.provider_channel),
         provider_paid_at = coalesce(p_provider_paid_at, coin_purchases.provider_paid_at),
         provider_amount_minor_units = coalesce(p_provider_amount_minor_units, coin_purchases.provider_amount_minor_units),
         provider_currency = upper(btrim(coalesce(p_provider_currency, ''))),
         failure_reason = null,
         updated_at = now()
   where id = v_row.id;

  purchase_user_id := v_row.user_id;
  purchased_coins := v_row.coins;
  wallet_balance := v_credit.wallet_balance;
  already_credited := v_credit.already_credited;
  return next;
end;
$$;

revoke all on function public.fulfill_coin_purchase(text, bigint, text, bigint, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.fulfill_coin_purchase(text, bigint, text, bigint, text, timestamptz)
  to service_role;

create or replace function public.fulfill_coin_purchase_with_fees(
  p_reference text,
  p_provider_amount_minor_units bigint,
  p_provider_currency text,
  p_provider_transaction_id bigint default null,
  p_provider_channel text default null,
  p_provider_paid_at timestamptz default null,
  p_provider_fees_minor_units bigint default null
)
returns table (
  purchase_user_id uuid,
  purchased_coins integer,
  wallet_balance integer,
  already_credited boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.coin_purchases;
  v_credit record;
  v_tx_id uuid;
  v_refunded bigint := 0;
  v_target integer := 0;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_reference is null or p_reference !~ '^[A-Za-z0-9_-]{1,200}$' then
    raise exception 'Invalid payment reference' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_reference, 0));

  select * into v_row from public.coin_purchases where reference = p_reference for update;
  if v_row.id is null then
    raise exception 'Unknown purchase reference' using errcode = 'P0002';
  end if;

  if v_row.currency <> upper(btrim(coalesce(p_provider_currency, ''))) then
    raise exception 'Currency mismatch' using errcode = '22000';
  end if;

  if p_provider_amount_minor_units is null or p_provider_amount_minor_units <= 0 then
    raise exception 'Amount mismatch' using errcode = '22000';
  end if;
  if p_provider_fees_minor_units is not null and (p_provider_fees_minor_units < 0 or p_provider_fees_minor_units >= p_provider_amount_minor_units) then
    raise exception 'Invalid provider fee' using errcode = '22000';
  end if;
  if v_row.amount_minor_units <> p_provider_amount_minor_units
     and p_provider_amount_minor_units - coalesce(p_provider_fees_minor_units, 0) <> v_row.amount_minor_units then
    raise exception 'Amount mismatch' using errcode = '22000';
  end if;

  if v_row.status = 'reversed' and v_row.credited_at is not null then
    raise exception 'Payment reversed' using errcode = '22000';
  end if;

  if v_row.credited_at is not null then
    select c.balance into wallet_balance from public.coins c where c.user_id = v_row.user_id;
    purchase_user_id := v_row.user_id;
    purchased_coins := v_row.coins;
    wallet_balance := coalesce(wallet_balance, 0);
    already_credited := true;
    return next;
    return;
  end if;

  select * into v_credit
  from public.coin_credit_once(
    v_row.user_id, p_reference, v_row.currency, v_row.amount_minor_units, v_row.coins
  );

  select t.id into v_tx_id
  from public.coin_transactions t
  where t.reference = p_reference and t.transaction_type = 'purchase'
  limit 1;

  select coalesce(sum(r.amount_minor_units), 0) into v_refunded
  from public.coin_purchase_refunds r
  where r.payment_reference = p_reference;
  v_target := floor(
    v_row.coins::numeric * least(v_refunded, v_row.amount_minor_units)
    / v_row.amount_minor_units
  )::integer;

  update public.coin_purchases
     set status = case
           when v_target >= v_row.coins then 'reversed'
           when v_target > 0 then 'partially_refunded'
           else 'credited'
         end,
         credited_at = now(),
         credited_transaction_id = v_tx_id,
         refunded_amount_minor_units = v_refunded,
         reversed_coins = v_target,
         reversed_at = case when v_target >= v_row.coins
                            then coalesce(reversed_at, now()) else reversed_at end,
         provider_transaction_id = coalesce(p_provider_transaction_id, coin_purchases.provider_transaction_id),
         provider_channel = coalesce(left(nullif(btrim(p_provider_channel), ''), 40), coin_purchases.provider_channel),
         provider_paid_at = coalesce(p_provider_paid_at, coin_purchases.provider_paid_at),
         provider_amount_minor_units = coalesce(p_provider_amount_minor_units, coin_purchases.provider_amount_minor_units),
         provider_fees_minor_units = p_provider_fees_minor_units,
         provider_currency = upper(btrim(coalesce(p_provider_currency, ''))),
         failure_reason = null,
         updated_at = now()
   where id = v_row.id;

  purchase_user_id := v_row.user_id;
  purchased_coins := v_row.coins;
  wallet_balance := v_credit.wallet_balance;
  already_credited := v_credit.already_credited;
  return next;
end;
$$;

revoke all on function public.fulfill_coin_purchase_with_fees(text,bigint,text,bigint,text,timestamptz,bigint)
  from public,anon,authenticated;
grant execute on function public.fulfill_coin_purchase_with_fees(text,bigint,text,bigint,text,timestamptz,bigint)
  to service_role;

-- ---------------------------------------------------------------------------
-- 6. A failed attempt can no longer overwrite a reversal
-- ---------------------------------------------------------------------------

create or replace function public.mark_coin_purchase_failed(
  payment_reference text,
  reason text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if payment_reference is null or payment_reference !~ '^[A-Za-z0-9_-]{1,200}$' then
    raise exception 'Invalid payment reference' using errcode = '22023';
  end if;

  update public.coin_purchases
     set status = 'failed',
         failure_reason = left(coalesce(reason, 'gateway reported failure'), 200),
         updated_at = now()
   where reference = payment_reference
     and credited_at is null
     and status in ('pending', 'failed');

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

revoke all on function public.mark_coin_purchase_failed(text, text) from public, anon, authenticated;
grant execute on function public.mark_coin_purchase_failed(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Restate the money-table access control (defence in depth)
--
-- 202610060003 / 202611010007 already revoked client writes; restating
-- them here means a database that skipped one of those migrations still
-- ends this one with no client write path to a balance or a ledger, and
-- no client-callable mint/refund RPC.
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
  f regprocedure;
begin
  foreach t in array array['coins', 'coin_transactions', 'coin_purchases',
                           'coin_purchase_refunds', 'coin_transfers']
  loop
    if to_regclass('public.' || t) is not null then
      execute format(
        'revoke insert, update, delete on table public.%I from public, anon, authenticated', t);
      execute format('grant all on table public.%I to service_role', t);
    end if;
  end loop;

  for f in
    select p.oid::regprocedure from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('purchase_whisper_coins', 'refund_whisper_coins',
                        'credit_verified_payment', 'coin_credit_once',
                        'begin_coin_purchase', 'get_coin_purchase',
                        'fulfill_coin_purchase', 'fulfill_coin_purchase_with_fees',
                        'mark_coin_purchase_failed', 'reverse_coin_purchase',
                        'coin_payment_reconciliation', 'payment_settlement_ready',
                        'admin_grant_coins', 'admin_deduct_coins')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;

-- ===========================================================================
-- AFTER APPLYING
--
--   * Confirm, as `authenticated`:
--       select public.reverse_coin_purchase(...);  -- permission denied
--       insert into public.coin_purchase_refunds ...; -- permission denied
--     and as service_role: a refund replay debits exactly once.
--   * Run: node tests/sql/payment-reversal.check.mjs
-- ===========================================================================
