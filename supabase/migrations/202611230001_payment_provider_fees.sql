-- Principal and provider fees are separate; only the server role can fulfill.
begin;
alter table public.coin_purchases add column if not exists provider_fees_minor_units bigint;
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
revoke all on function public.fulfill_coin_purchase_with_fees(text,bigint,text,bigint,text,timestamptz,bigint) from public,anon,authenticated;
grant execute on function public.fulfill_coin_purchase_with_fees(text,bigint,text,bigint,text,timestamptz,bigint) to service_role;
create or replace function public.payment_settlement_ready() returns boolean
language sql stable security definer set search_path='' as $$
  select to_regprocedure('public.fulfill_coin_purchase_with_fees(text,bigint,text,bigint,text,timestamptz,bigint)') is not null
    and to_regprocedure('public.get_coin_purchase(text)') is not null
    and to_regprocedure('public.begin_coin_purchase(uuid,text,integer,bigint,text,text,text)') is not null
    and to_regprocedure('public.fulfill_coin_purchase(text,bigint,text,bigint,text,timestamptz)') is not null
    and to_regprocedure('public.coin_credit_once(uuid,text,text,bigint,integer)') is not null
$$;
revoke all on function public.payment_settlement_ready() from public,anon,authenticated;
grant execute on function public.payment_settlement_ready() to service_role;
commit;
