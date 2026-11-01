begin;
-- Client callers can read their wallet; only audited definer functions and
-- server payment verification can write money rows or mint a purchased balance.
do $$ declare v_table text; v_fn regprocedure; begin
 foreach v_table in array array['coins','coin_transactions','chat_unlocks','anonymous_sender_reveals'] loop
  if to_regclass('public.'||v_table) is not null then
   execute format('revoke insert,update,delete on table public.%I from public,anon,authenticated',v_table);
   execute format('grant select,insert,update,delete on table public.%I to service_role',v_table);
  end if;
 end loop;
 for v_fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('purchase_whisper_coins','credit_verified_payment','refund_whisper_coins','refund_whisper_coins_for','admin_grant_coins') loop
  execute format('revoke all on function %s from public,anon,authenticated',v_fn);
  execute format('grant execute on function %s to service_role',v_fn);
 end loop;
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
  new_balance integer;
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
     released at commit, when the ledger row becomes visible. */
  perform pg_advisory_xact_lock(hashtextextended(payment_reference, 0));

  if exists(select 1 from public.coin_transactions t where t.reference=payment_reference
    and t.transaction_type='purchase' and t.user_id<>target_user) then
    raise exception 'Payment reference belongs to another account' using errcode='42501';
  end if;

  -- Replay guard: the reference credits at most one purchase row, ever.
  -- A replay returns the CURRENT balance unchanged — the route can answer the
  -- second callback with the same success the first one got, instead of
  -- double-crediting or surfacing a scary error for a harmless double-tap.
  if exists (
    select 1 from public.coin_transactions
    where reference = payment_reference
      and transaction_type = 'purchase'
  ) then
    select balance into new_balance from public.coins where user_id = target_user;
    return coalesce(new_balance, 0);
  end if;

  perform public.ensure_coin_wallet(target_user);

  -- Guarded credit: `returning` is what proves the wallet exists and moved;
  -- a missing wallet raises instead of writing a ledger row nobody owns.
  update public.coins
     set balance = balance + coin_amount, updated_at = now()
   where user_id = target_user
  returning balance into new_balance;

  if new_balance is null then
    raise exception 'Wallet not found' using errcode = 'P0002';
  end if;

  insert into public.coin_transactions (user_id, transaction_type, amount, description, reference, metadata)
  values (
    target_user, 'purchase', coin_amount,
    left(coalesce(nullif(btrim(currency_code), ''), 'NGN') || ' coin purchase', 200),
    payment_reference,
    jsonb_build_object('amount_minor_units', v_amount, 'currency', upper(left(coalesce(currency_code, 'NGN'), 3)))
  );

  return new_balance;
end;
$$;

revoke all on function public.credit_verified_payment(uuid, text, text, bigint, integer)
  from public, anon, authenticated;
grant execute on function public.credit_verified_payment(uuid, text, text, bigint, integer)
  to service_role;


create unique index if not exists coin_purchase_reference_guard on public.coin_transactions(reference)
 where transaction_type='purchase' and reference is not null;
notify pgrst,'reload schema';
commit;
