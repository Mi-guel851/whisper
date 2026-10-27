-- ============================================================================
-- 202610240001_verification_cost_600.sql
--
-- VERIFICATION PRICING UPDATE: 100 coins -> 600 coins
--
--   1. Allows 600 coins in `verification_applications_amount_paid_check` while
--      keeping 40 and 100 valid so historical rows remain intact.
--   2. Updates `purchase_verification_application(uuid, boolean)` to charge
--      600 coins atomically, preserving the 1-month minimum account age check
--      from 202610210005.
--   3. Updates `expire_verifications()` so opt-in auto-renewals charge 600
--      coins and notify with the 600-coin fee.
--
-- Client constants live in lib/verification.ts (web) and
-- whisper-native/lib/verification.ts (native) and match 600.
-- Safe and idempotent to re-run.
-- ============================================================================

begin;

do $$
begin
  alter table public.verification_applications
    drop constraint if exists verification_applications_amount_paid_check;
  if not exists (
    select 1 from public.verification_applications
    where not (amount_paid in (40, 100, 600))
  ) then
    alter table public.verification_applications
      add constraint verification_applications_amount_paid_check
      check (amount_paid in (40, 100, 600)); -- 40 and 100 kept so historical rows stay valid
  else
    raise notice 'catch-up: amount_paid check left dropped - rows outside the price set exist';
  end if;
end $$;

comment on column public.profiles.verification_auto_renew is
  'User opt-in: when their verified badge expires, automatically pay 600 coins and submit a new application for review.';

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
     set balance = c.balance - 600, updated_at = now()
   where c.user_id = target_user and c.balance >= 600
  returning c.balance into v_balance;

  if v_balance is null then
    return jsonb_build_object('success', false, 'error', 'insufficient_coins');
  end if;

  insert into public.verification_applications (user_id, status, amount_paid, auto_renew)
  values (target_user, 'pending', 600, coalesce(purchase_verification_application.auto_renew, false))
  returning id into v_application_id;

  update public.profiles p
     set verification_auto_renew = coalesce(purchase_verification_application.auto_renew, false)
   where p.id = target_user;

  insert into public.coin_transactions (user_id, transaction_type, amount, description, metadata)
  values (target_user, 'spend', -600, 'Verification application',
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
  'Requires an account at least one calendar month old before the atomic 600-coin review purchase. Approval, not payment, grants a badge.';

revoke all on function public.purchase_verification_application(uuid, boolean) from public, anon;
grant execute on function public.purchase_verification_application(uuid, boolean) to authenticated, service_role;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'expire_verifications'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.expire_verifications()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expired integer := 0;
  v_soon_notice integer := 0;
  v_renewed integer := 0;
  v_renew_failed integer := 0;
  v_rec record;
  v_balance integer;
  v_new_app uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  -- 1. Expiring within 24h: one heads-up per application.
  for v_rec in
    select p.id as uid, a.id as app_id, p.verification_auto_renew as auto_renew
    from public.profiles p
    join public.verification_applications a
      on a.user_id = p.id and a.status = 'approved'
    where p.is_verified
      and p.verification_expires_at > now()
      and p.verification_expires_at <= now() + interval '24 hours'
  loop
    insert into public.notifications (user_id, type, title, body, source_id)
    values (
      v_rec.uid,
      'verification',
      'Your verification expires soon',
      case when v_rec.auto_renew
        then 'Your Whisper verified badge expires within 24 hours. Auto-renew is on: 600 coins will be charged and a new application submitted when it ends — make sure your wallet is topped up.'
        else 'Your Whisper verified badge expires within 24 hours. Apply again to stay verified.'
      end,
      v_rec.app_id
    )
    on conflict do nothing;
    if found then v_soon_notice := v_soon_notice + 1; end if;
  end loop;

  -- 2. Everything past its expiry: badge off, application marked expired,
  --    then auto-renew if the user opted in and can pay.
  for v_rec in
    select p.id as uid, p.verification_expires_at as exp, a.id as app_id,
           p.verification_auto_renew as auto_renew
    from public.profiles p
    left join public.verification_applications a
      on a.user_id = p.id and a.status = 'approved'
    where p.is_verified
      and p.verification_expires_at is not null
      and p.verification_expires_at <= now()
  loop
    update public.profiles
       set is_verified = false
     where id = v_rec.uid and is_verified;

    update public.verification_applications
       set status = 'expired'
     where user_id = v_rec.uid and status = 'approved';

    v_expired := v_expired + 1;

    if v_rec.auto_renew
       and not exists (select 1 from public.verification_applications a
                       where a.user_id = v_rec.uid and a.status = 'pending') then
      perform public.ensure_coin_wallet(v_rec.uid);
      v_balance := null;
      update public.coins c
         set balance = c.balance - 600, updated_at = now()
       where c.user_id = v_rec.uid and c.balance >= 600
      returning c.balance into v_balance;

      if v_balance is not null then
        insert into public.verification_applications (user_id, status, amount_paid, auto_renew)
        values (v_rec.uid, 'pending', 600, true)
        returning id into v_new_app;

        insert into public.coin_transactions (user_id, transaction_type, amount, description, metadata)
        values (v_rec.uid, 'spend', -600, 'Verification auto-renewal',
                jsonb_build_object('application_id', v_new_app, 'renewed_from', v_rec.app_id));

        insert into public.notifications (user_id, type, title, body, source_id)
        values (
          v_rec.uid,
          'verification',
          'Verification auto-renewed',
          'Your verification ended, so 600 coins were charged and a new application was submitted for review. Your badge returns once Whisper Officials approve it.',
          v_new_app
        )
        on conflict do nothing;
        v_renewed := v_renewed + 1;
      else
        insert into public.notifications (user_id, type, title, body, source_id)
        values (
          v_rec.uid,
          'verification',
          'Auto-renew failed — not enough coins',
          'Your verification expired and auto-renew could not charge 600 coins. Top up your wallet and apply again to get your badge back.',
          v_rec.app_id
        )
        on conflict do nothing;
        v_renew_failed := v_renew_failed + 1;
      end if;
    else
      insert into public.notifications (user_id, type, title, body, source_id)
      values (
        v_rec.uid,
        'verification',
        'Verification expired',
        'Your Whisper verification has expired. Apply again to become verified.',
        v_rec.app_id
      )
      on conflict do nothing;
    end if;
  end loop;

  return jsonb_build_object(
    'expired', v_expired,
    'expiring_soon_notices', v_soon_notice,
    'auto_renewed', v_renewed,
    'auto_renew_failed', v_renew_failed
  );
end;
$$;

revoke all on function public.expire_verifications() from public, anon, authenticated;
grant execute on function public.expire_verifications() to service_role;

notify pgrst, 'reload schema';

commit;
