-- ===========================================================================
-- PAYSTACK PRODUCTION RECOVERY — server-created purchase records
--
-- THE PROBLEM THIS MIGRATION CLOSES
--
-- Until now the only durable statement of "who bought how many coins" was the
-- Paystack transaction itself: the owner and the coin quantity rode in the
-- gateway's `metadata`, and the credit path re-derived a price from live FX at
-- settlement time. Two consequences, both observed in production:
--
--   1. A payment was only creditable while its metadata was intact and its
--      re-derived amount still matched. Anything else (a metadata-less charge,
--      a foreign buyer whose NGN/USD rate drifted outside the 5% band, a
--      charge whose customer email was not the masked account address) was
--      refused AFTER the money had been taken — and refused silently, because
--      the webhook had no purchase record to compare against.
--   2. There was nothing to reconcile against. A successful Paystack
--      transaction that never reached the app could only be found by hand in
--      the dashboard, and the only way to fix it was a blind admin grant.
--
-- WHAT THIS ADDS
--
--   public.coin_purchases — one row per checkout, created by the SERVER before
--   the checkout opens. It locks the owner, the coin quantity, the amount in
--   minor units, the currency and the pricing region at the moment of sale. The
--   client never supplies a price, and settlement compares the gateway's
--   numbers against this row instead of recomputing them from today's FX.
--
--   public.begin_coin_purchase(...)      — the only way a pending row is made
--   public.get_coin_purchase(text)       — read one row by reference
--   public.fulfill_coin_purchase(...)    — atomic, idempotent fulfilment:
--                                          verify → credit → complete, or
--                                          nothing at all
--   public.mark_coin_purchase_failed(...) — close a charge the gateway reports
--                                          as failed/abandoned
--   public.coin_payment_reconciliation() — the purchase ledger joined against
--                                          the coin ledger, for the admin
--                                          reconciliation report
--   public.coin_credit_once(...)         — the ONE wallet-credit primitive.
--                                          credit_verified_payment (the legacy
--                                          path still used by old app builds)
--                                          is now a thin wrapper over it, so
--                                          the webhook, /verify, the admin
--                                          recovery tool and legacy references
--                                          cannot drift apart.
--
-- GUARANTEES
--
--   * Idempotent: a reference credits at most one purchase ledger row, ever.
--     Replays, concurrent deliveries and webhook/verify races all converge on
--     the same row; the second caller gets the current balance back.
--   * Atomic: the wallet update, the ledger insert and the purchase row's
--     `credited` transition are in one transaction. A failure rolls back all
--     three — there is no state where coins moved but the purchase still reads
--     `pending`, or vice versa.
--   * Serialized: every path takes the same transaction-scoped advisory lock
--     on the payment reference before checking the replay guard.
--   * Server-only: every function here is EXECUTE-revoked from public, anon
--     and authenticated and granted to service_role only. RLS is enabled on
--     coin_purchases; a signed-in user may read their own rows and nothing
--     else. There is no client write path.
--
-- ROLLBACK
--   drop the functions and the table. The coin ledger and wallet balances are
--   untouched by this migration (it only adds a new table and new functions),
--   so a rollback does not move anybody's coins.
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. The purchase ledger
-- ---------------------------------------------------------------------------

create table if not exists public.coin_purchases (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  coins integer not null,
  amount_minor_units bigint not null,
  currency text not null,
  region text not null default 'ngn',
  status text not null default 'pending',
  provider_transaction_id bigint,
  provider_channel text,
  provider_paid_at timestamptz,
  provider_amount_minor_units bigint,
  provider_currency text,
  credited_at timestamptz,
  credited_transaction_id uuid references public.coin_transactions(id) on delete set null,
  customer_email text,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint coin_purchases_reference_format check (reference ~ '^[A-Za-z0-9_-]{1,200}$'),
  constraint coin_purchases_coins_positive check (coins > 0 and coins <= 1000000),
  constraint coin_purchases_amount_positive check (amount_minor_units > 0),
  constraint coin_purchases_currency_iso check (currency ~ '^[A-Z]{3}$'),
  constraint coin_purchases_region check (region in ('ngn', 'usd_via_ngn')),
  constraint coin_purchases_status check (status in ('pending', 'credited', 'failed', 'abandoned')),
  /* `credited` and a credit timestamp are the same fact, stated twice so a
     half-written row is rejected by the database rather than discovered by a
     reconciliation report. */
  constraint coin_purchases_credited_shape check ((status = 'credited') = (credited_at is not null))
);

comment on table public.coin_purchases is
  'Server-created Paystack purchase records (202611200001). The row is written before checkout opens and completed atomically with the coin credit, so a successful gateway transaction always has a Whisper-side record of who bought how many coins and at what price. Service-role only; clients may read their own rows.';

create index if not exists coin_purchases_user_created_idx
  on public.coin_purchases (user_id, created_at desc);
create index if not exists coin_purchases_status_created_idx
  on public.coin_purchases (status, created_at desc);
create unique index if not exists coin_purchases_provider_transaction_idx
  on public.coin_purchases (provider_transaction_id)
  where provider_transaction_id is not null;

-- ---------------------------------------------------------------------------
-- 2. Access control: read your own rows, write nothing
-- ---------------------------------------------------------------------------

alter table public.coin_purchases enable row level security;

-- Drop-before-create, the convention every migration since 202610210007
-- follows: CREATE POLICY has no IF NOT EXISTS, so a rerun over committed state
-- fails with 42710 without this line.
drop policy if exists "Users read own coin purchases" on public.coin_purchases;
create policy "Users read own coin purchases" on public.coin_purchases
  for select to authenticated using (auth.uid() = user_id);

revoke insert, update, delete on table public.coin_purchases from public, anon, authenticated;
grant select on table public.coin_purchases to authenticated;
grant all on table public.coin_purchases to service_role;

-- ---------------------------------------------------------------------------
-- 3. The one wallet-credit primitive
--
-- Every settlement path lands here. It is deliberately the same rule chain the
-- previous credit_verified_payment implemented — signature-verified callers
-- only, a reference that credits once, a wallet that must exist, a ledger row
-- that commits with the balance — factored out so the purchase path and the
-- legacy path cannot diverge.
-- ---------------------------------------------------------------------------

-- Drop any dependency-free stale signature before replacing (42P13: CREATE OR
-- REPLACE cannot change a return type).
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'coin_credit_once'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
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

  /* Serialize on the reference before checking, so two simultaneous
     verifications of one Paystack reference queue instead of both passing the
     "already credited?" test and both crediting. Transaction-scoped lock:
     released at commit, when the ledger row becomes visible. Re-entrant, so a
     caller that already took it (fulfill_coin_purchase) pays nothing. */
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

  return query select v_balance, false;
end;
$$;

revoke all on function public.coin_credit_once(uuid, text, text, bigint, integer)
  from public, anon, authenticated;
grant execute on function public.coin_credit_once(uuid, text, text, bigint, integer)
  to service_role;

-- ---------------------------------------------------------------------------
-- 4. Legacy compatibility: the pre-20261120 entry point, same guarantees
--
-- Old app builds (already installed APKs) and legacy references still call
-- credit_verified_payment. Its signature and its integer return value must not
-- change; only where the work happens does.
-- ---------------------------------------------------------------------------

-- Drop any dependency-free stale signature before replacing (42P13: CREATE OR
-- REPLACE cannot change a return type).
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'credit_verified_payment'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.credit_verified_payment(
  target_user uuid,
  payment_reference text,
  currency_code text,
  amount_minor_units bigint,
  coin_amount integer
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result record;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  select * into v_result
  from public.coin_credit_once(target_user, payment_reference, currency_code, amount_minor_units, coin_amount);

  return v_result.wallet_balance;
end;
$$;

revoke all on function public.credit_verified_payment(uuid, text, text, bigint, integer)
  from public, anon, authenticated;
grant execute on function public.credit_verified_payment(uuid, text, text, bigint, integer)
  to service_role;

-- ---------------------------------------------------------------------------
-- 5. Opening a purchase
-- ---------------------------------------------------------------------------

-- Drop any dependency-free stale signature before replacing (42P13: CREATE OR
-- REPLACE cannot change a return type).
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'begin_coin_purchase'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.begin_coin_purchase(
  target_user uuid,
  payment_reference text,
  coin_amount integer,
  amount_minor_units bigint,
  currency_code text,
  pricing_region text,
  billing_email text default null
)
returns public.coin_purchases
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.coin_purchases;
  v_open integer;
  v_region text := coalesce(nullif(btrim(pricing_region), ''), 'ngn');
  /* Exactly three letters after trimming. Deliberately NOT truncated with
     left(): "naira" must be rejected, not silently stored as "NAI". */
  v_currency text := upper(btrim(coalesce(nullif(btrim(currency_code), ''), 'NGN')));
  v_amount bigint := coalesce(amount_minor_units, 0);
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  if target_user is null then
    raise exception 'target_user required' using errcode = '22023';
  end if;
  if payment_reference is null or payment_reference !~ '^[A-Za-z0-9_-]{1,200}$' then
    raise exception 'Invalid payment reference' using errcode = '22023';
  end if;
  /* The product minimum (MIN_COIN_PURCHASE, today 1,000) is enforced by the
     server route that calls this. The database enforces what must never be
     true of any row: a non-positive or absurdly large quantity, a non-positive
     amount, a non-ISO currency. */
  if coin_amount is null or coin_amount <= 0 or coin_amount > 1000000 then
    raise exception 'Invalid coin amount' using errcode = '22023';
  end if;
  if v_amount <= 0 or v_amount > 1000000000000 then
    raise exception 'Invalid amount' using errcode = '22023';
  end if;
  if v_currency !~ '^[A-Z]{3}$' then
    raise exception 'Invalid currency' using errcode = '22023';
  end if;
  if v_region not in ('ngn', 'usd_via_ngn') then
    raise exception 'Invalid pricing region' using errcode = '22023';
  end if;

  /* An abandoned checkout should not pile up forever, and a script that opens
     a thousand of them should fail: at most 20 open purchases per account.
     Old ones age out of `pending` through the reconciliation report. */
  select count(*) into v_open
  from public.coin_purchases
  where user_id = target_user
    and status = 'pending'
    and created_at > now() - interval '1 day';
  if v_open >= 20 then
    raise exception 'Too many open purchases' using errcode = '54000';
  end if;

  insert into public.coin_purchases (
    reference, user_id, coins, amount_minor_units, currency, region, status, customer_email
  ) values (
    payment_reference, target_user, coin_amount, v_amount, v_currency, v_region, 'pending',
    nullif(left(coalesce(billing_email, ''), 320), '')
  )
  on conflict (reference) do nothing
  returning * into v_row;

  if v_row.id is null then
    /* The reference already exists. It is server-generated and therefore a
       collision (or a replayed request), never a reason to overwrite the
       original owner, quantity or price. */
    select * into v_row from public.coin_purchases where reference = payment_reference;
    if v_row.user_id is distinct from target_user then
      raise exception 'Payment reference belongs to another account' using errcode = '42501';
    end if;
  end if;

  return v_row;
end;
$$;

revoke all on function public.begin_coin_purchase(uuid, text, integer, bigint, text, text, text)
  from public, anon, authenticated;
grant execute on function public.begin_coin_purchase(uuid, text, integer, bigint, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 6. Reading a purchase (the verify route binds ownership before it calls
--    Paystack, so a probe of someone else's reference answers 403 without a
--    gateway round trip)
-- ---------------------------------------------------------------------------

-- Drop any dependency-free stale signature before replacing (42P13: CREATE OR
-- REPLACE cannot change a return type).
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'get_coin_purchase'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.get_coin_purchase(payment_reference text)
returns public.coin_purchases
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.coin_purchases;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if payment_reference is null or payment_reference !~ '^[A-Za-z0-9_-]{1,200}$' then
    raise exception 'Invalid payment reference' using errcode = '22023';
  end if;
  select * into v_row from public.coin_purchases where reference = payment_reference;
  return v_row; -- NULL when there is no server-created record (legacy reference)
end;
$$;

revoke all on function public.get_coin_purchase(text) from public, anon, authenticated;
grant execute on function public.get_coin_purchase(text) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Fulfilment: verify → credit → complete, atomically and once
--
-- The caller has already established that the gateway says `success`. This
-- function is the last line: it refuses a provider amount or currency that
-- does not match the row the server itself wrote at checkout time, credits the
-- exact quantity that row names, and marks the row credited in the same
-- transaction. A replay returns the current balance with already_credited
-- TRUE and touches nothing.
-- ---------------------------------------------------------------------------

-- Drop any dependency-free stale signature before replacing (42P13: CREATE OR
-- REPLACE cannot change a return type).
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'fulfill_coin_purchase'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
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

  /* The gateway's numbers must match the row the server wrote at checkout.
     This is the whole point of the record: the price and quantity were fixed
     before the buyer ever saw a payment sheet. A `failed` row is still
     fulfilable — a delayed success event after a failed attempt is a real
     Paystack sequence and the buyer's money is real. */
  if v_row.currency <> upper(btrim(coalesce(p_provider_currency, ''))) then
    raise exception 'Currency mismatch' using errcode = '22000';
  end if;

  if v_row.amount_minor_units <> coalesce(p_provider_amount_minor_units, -1) then
    raise exception 'Amount mismatch' using errcode = '22000';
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

  update public.coin_purchases
     set status = 'credited',
         credited_at = now(),
         credited_transaction_id = v_tx_id,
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

-- ---------------------------------------------------------------------------
-- 8. Closing a purchase the gateway reports as failed
--
-- Never credits, never touches a credited row, never overwrites a completion.
-- ---------------------------------------------------------------------------

-- Drop any dependency-free stale signature before replacing (42P13: CREATE OR
-- REPLACE cannot change a return type).
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'mark_coin_purchase_failed'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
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
     and status <> 'credited';

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

revoke all on function public.mark_coin_purchase_failed(text, text) from public, anon, authenticated;
grant execute on function public.mark_coin_purchase_failed(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 9. Reconciliation: purchases full-outer-joined with purchase credits
--
-- Powers the admin-only report. Returns BOTH sides of the join on purpose:
--
--   * a purchase row with no credit      → paid? uncredited? = the recovery case
--   * a credit with no purchase row      → a legacy/older payment, redeemed
--                                          before this table existed
--   * both                                → settled, or a mismatch between the
--                                          quantity sold and the quantity
--                                          credited (surfaced, never fixed
--                                          automatically)
-- ---------------------------------------------------------------------------

-- Drop any dependency-free stale signature before replacing (42P13: CREATE OR
-- REPLACE cannot change a return type).
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'coin_payment_reconciliation'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.coin_payment_reconciliation(
  from_ts timestamptz,
  to_ts timestamptz
)
returns table (
  payment_reference text,
  purchase_user_id uuid,
  purchase_coins integer,
  purchase_amount_minor_units bigint,
  purchase_currency text,
  purchase_status text,
  purchase_created_at timestamptz,
  purchase_credited_at timestamptz,
  credit_user_id uuid,
  credit_coins integer,
  credit_created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  return query
  select
    coalesce(p.reference, t.reference) as payment_reference,
    p.user_id,
    p.coins,
    p.amount_minor_units,
    p.currency,
    p.status,
    p.created_at,
    p.credited_at,
    t.user_id,
    t.amount,
    t.created_at
  from public.coin_purchases p
  full outer join public.coin_transactions t
    on t.transaction_type = 'purchase'
   and t.reference = p.reference
  where (p.created_at >= from_ts and p.created_at <= to_ts)
     or (t.created_at >= from_ts and t.created_at <= to_ts)
  order by coalesce(p.created_at, t.created_at) desc;
end;
$$;

revoke all on function public.coin_payment_reconciliation(timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.coin_payment_reconciliation(timestamptz, timestamptz)
  to service_role;

notify pgrst, 'reload schema';
commit;

-- ===========================================================================
-- AFTER APPLYING
--
--   * No environment change is needed. The routes already use the service role.
--   * Confirm, as `authenticated`:
--       select * from public.coin_purchases;                    -- own rows only
--       select public.begin_coin_purchase(...);                 -- permission denied
--       select public.fulfill_coin_purchase(...);               -- permission denied
--     and as service_role: both succeed.
--   * Run: node tests/sql/coin-purchase-records.check.mjs
-- ===========================================================================
