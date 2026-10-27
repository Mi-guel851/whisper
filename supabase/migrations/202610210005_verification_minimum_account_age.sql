-- Verification is available only after a full calendar month on Whisper.
-- Replaces the current two-argument purchase RPC (202609190005); all checks,
-- wallet debit, receipt, notification and grants remain in the same transaction.
-- Apply AFTER 202609190005. Do not use profiles.created_at: it is client-editable.

begin;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'purchase_verification_application'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.purchase_verification_application(target_user uuid, auto_renew boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_application_id uuid;
  v_balance integer;
begin
  if auth.uid() is null or auth.uid() <> target_user then
    return jsonb_build_object('success', false, 'error', 'unauthorized');
  end if;

  if not exists (select 1 from public.profiles p where p.id = target_user) then
    return jsonb_build_object('success', false, 'error', 'user_not_found');
  end if;

  perform 1 from public.profiles p where p.id = target_user for update;

  -- Account age comes from auth.users, not a client-editable profile timestamp.
  -- Check before touching the wallet, so an ineligible account is never charged.
  if not exists (
    select 1 from auth.users u
    where u.id = target_user
      and u.created_at + interval '1 month' <= now()
  ) then
    return jsonb_build_object('success', false, 'error', 'account_too_new');
  end if;

  if public.user_is_verified(target_user) then
    return jsonb_build_object('success', false, 'error', 'already_verified');
  end if;

  if exists (
    select 1 from public.verification_applications a
    where a.user_id = target_user and a.status = 'pending'
  ) then
    return jsonb_build_object('success', false, 'error', 'already_pending');
  end if;

  perform public.ensure_coin_wallet(target_user);

  update public.coins c
     set balance = c.balance - 100, updated_at = now()
   where c.user_id = target_user and c.balance >= 100
  returning c.balance into v_balance;

  if v_balance is null then
    return jsonb_build_object('success', false, 'error', 'insufficient_coins');
  end if;

  insert into public.verification_applications (user_id, status, amount_paid, auto_renew)
  values (target_user, 'pending', 100, coalesce(purchase_verification_application.auto_renew, false))
  returning id into v_application_id;

  update public.profiles p
     set verification_auto_renew = coalesce(purchase_verification_application.auto_renew, false)
   where p.id = target_user;

  insert into public.coin_transactions (user_id, transaction_type, amount, description, metadata)
  values (target_user, 'spend', -100, 'Verification application',
          jsonb_build_object('application_id', v_application_id,
                             'auto_renew', coalesce(purchase_verification_application.auto_renew, false)));

  insert into public.notifications (user_id, type, title, body, source_id)
  values (
    target_user,
    'verification',
    'Verification application submitted',
    'Your verification application has been submitted and is awaiting review by Whisper Officials.',
    v_application_id
  )
  on conflict do nothing;

  return jsonb_build_object(
    'success', true,
    'application_id', v_application_id,
    'status', 'pending',
    'auto_renew', coalesce(purchase_verification_application.auto_renew, false),
    'balance', v_balance
  );
end;
$$;

comment on function public.purchase_verification_application(uuid, boolean) is
  'Requires an account at least one calendar month old before the atomic 100-coin review purchase. Approval, not payment, grants a badge.';

revoke all on function public.purchase_verification_application(uuid, boolean) from public, anon;
grant execute on function public.purchase_verification_application(uuid, boolean) to authenticated, service_role;

commit;
