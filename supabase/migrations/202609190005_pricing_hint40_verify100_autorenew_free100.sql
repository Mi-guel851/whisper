-- ============================================================================
-- 202609190005_pricing_hint40_verify100_autorenew_free100.sql
--
-- PRICING + PAYWALL CHANGES
--
--   1. Sender hint unlock:            5 coins  -> 40 coins
--   2. Verification application:     40 coins  -> 100 coins
--   3. Verification auto-renew:      new opt-in toggle. When an auto-renew
--      badge expires, the sweep charges 100 coins and opens a fresh pending
--      application automatically (review is still by Whisper Officials).
--      If the wallet can't cover it, the user is told and nothing is charged.
--   4. Chat free tier = 100 SENT MESSAGES per conversation, enforced in the
--      direct_messages INSERT policy. Message #101 is refused by the database
--      until the sender has unlocked the conversation (chat_unlocks, 40 coins,
--      permanent). Previously the cap only existed in the web client.
--
-- Client constants live in lib/coins.ts, lib/verification.ts (web) and
-- whisper-native/lib/coins.ts and must match the numbers here.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Hint unlock: 40 coins.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'unlock_hint_with_coins'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.unlock_hint_with_coins(target_message_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare current_balance integer;
declare owns_message boolean;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select exists(select 1 from public.messages where id = target_message_id and recipient_id = auth.uid()) into owns_message;
  if not owns_message then raise exception 'Message not found'; end if;
  perform public.ensure_coin_wallet(auth.uid());
  if exists(select 1 from public.anonymous_sender_reveals where user_id = auth.uid() and message_id = target_message_id) then
    select balance into current_balance from public.coins where user_id = auth.uid();
    return current_balance;
  end if;
  update public.coins set balance = balance - 40, updated_at = now()
  where user_id = auth.uid() and balance >= 40 returning balance into current_balance;
  if current_balance is null then raise exception 'You need 40 coins to unlock this hint.'; end if;
  insert into public.anonymous_sender_reveals (user_id, message_id) values (auth.uid(), target_message_id);
  insert into public.coin_transactions (user_id, transaction_type, amount, description, metadata)
  values (auth.uid(), 'spend', -40, 'Unlock Hint', jsonb_build_object('message_id', target_message_id));
  return current_balance;
end;
$$;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'reveal_sender_with_coins'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.reveal_sender_with_coins(target_message_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
begin
  return public.unlock_hint_with_coins(target_message_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Verification: 100 coins, plus the auto-renew columns.
-- ---------------------------------------------------------------------------

do $$
begin
  alter table public.verification_applications
    drop constraint if exists verification_applications_amount_paid_check;
  -- Catch-up guard: a deployment already charging the 600-coin price holds
    -- rows this set rejects; 202610240001 re-adds the wide (40,100,600) set.
  if not exists (
    select 1 from public.verification_applications
    where not (amount_paid in (40, 100))
  ) then
    alter table public.verification_applications
      add constraint verification_applications_amount_paid_check
      check (amount_paid in (40, 100));  -- 40 kept so historical rows stay valid
  else
    raise notice 'catch-up: amount_paid check left dropped - rows predate this price set';
  end if;
end $$;

alter table public.verification_applications
  add column if not exists auto_renew boolean not null default false;

alter table public.profiles
  add column if not exists verification_auto_renew boolean not null default false;

comment on column public.profiles.verification_auto_renew is
  'User opt-in: when their verified badge expires, automatically pay 100 coins and submit a new application for review.';

-- The profile guard trigger only watches is_verified / verification_expires_at,
-- so users may flip this column themselves through the RPC below.

drop function if exists public.purchase_verification_application(uuid);
drop function if exists public.purchase_verification_application(uuid, boolean);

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
  'Deducts exactly 100 coins and opens a pending verification application, atomically, recording the user''s auto-renew preference. Grants nothing: the badge stays off until an admin approves.';

revoke all on function public.purchase_verification_application(uuid, boolean) from public, anon;
grant execute on function public.purchase_verification_application(uuid, boolean) to authenticated, service_role;

-- Toggle auto-renew at any time (e.g. from the active-badge screen).
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_verification_auto_renew'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.set_verification_auto_renew(enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return jsonb_build_object('success', false, 'error', 'unauthorized');
  end if;
  update public.profiles p
     set verification_auto_renew = coalesce(enabled, false)
   where p.id = auth.uid();
  update public.verification_applications a
     set auto_renew = coalesce(enabled, false)
   where a.user_id = auth.uid() and a.status in ('pending', 'approved');
  return jsonb_build_object('success', true, 'auto_renew', coalesce(enabled, false));
end;
$$;

revoke all on function public.set_verification_auto_renew(boolean) from public, anon;
grant execute on function public.set_verification_auto_renew(boolean) to authenticated, service_role;

-- my_verification_status now reports auto_renew.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'my_verification_status'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.my_verification_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_verified boolean;
  v_expires timestamptz;
  v_auto_renew boolean;
  v_latest public.verification_applications%rowtype;
begin
  if auth.uid() is null then
    return jsonb_build_object('success', false, 'error', 'unauthorized');
  end if;

  select p.is_verified, p.verification_expires_at, p.verification_auto_renew
    into v_verified, v_expires, v_auto_renew
  from public.profiles p
  where p.id = auth.uid();

  select *
    into v_latest
  from public.verification_applications a
  where a.user_id = auth.uid()
  order by a.submitted_at desc
  limit 1;

  return jsonb_build_object(
    'success', true,
    'verified', coalesce(v_verified, false)
      and v_expires is not null
      and v_expires > now(),
    'expires_at', v_expires,
    'auto_renew', coalesce(v_auto_renew, false),
    'latest', case when v_latest.id is null then null else jsonb_build_object(
      'id', v_latest.id,
      'status', v_latest.status,
      'amount_paid', v_latest.amount_paid,
      'auto_renew', v_latest.auto_renew,
      'submitted_at', v_latest.submitted_at,
      'reviewed_at', v_latest.reviewed_at,
      'rejection_reason', v_latest.rejection_reason,
      'activated_at', v_latest.activated_at,
      'expires_at', v_latest.expires_at
    ) end,
    'history', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id,
        'status', a.status,
        'amount_paid', a.amount_paid,
        'auto_renew', a.auto_renew,
        'submitted_at', a.submitted_at,
        'reviewed_at', a.reviewed_at,
        'rejection_reason', a.rejection_reason,
        'activated_at', a.activated_at,
        'expires_at', a.expires_at
      ) order by a.submitted_at desc), '[]'::jsonb)
      from public.verification_applications a
      where a.user_id = auth.uid()
    )
  );
end;
$$;

revoke all on function public.my_verification_status() from public, anon;
grant execute on function public.my_verification_status() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. The expiry sweep performs auto-renewals.
-- ---------------------------------------------------------------------------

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
        then 'Your Whisper verified badge expires within 24 hours. Auto-renew is on: 100 coins will be charged and a new application submitted when it ends — make sure your wallet is topped up.'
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
         set balance = c.balance - 100, updated_at = now()
       where c.user_id = v_rec.uid and c.balance >= 100
      returning c.balance into v_balance;

      if v_balance is not null then
        insert into public.verification_applications (user_id, status, amount_paid, auto_renew)
        values (v_rec.uid, 'pending', 100, true)
        returning id into v_new_app;

        insert into public.coin_transactions (user_id, transaction_type, amount, description, metadata)
        values (v_rec.uid, 'spend', -100, 'Verification auto-renewal',
                jsonb_build_object('application_id', v_new_app, 'renewed_from', v_rec.app_id));

        insert into public.notifications (user_id, type, title, body, source_id)
        values (
          v_rec.uid,
          'verification',
          'Verification auto-renewed',
          'Your verification ended, so 100 coins were charged and a new application was submitted for review. Your badge returns once Whisper Officials approve it.',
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
          'Your verification expired and auto-renew could not charge 100 coins. Top up your wallet and apply again to get your badge back.',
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

-- ---------------------------------------------------------------------------
-- 4. Chat free tier: 100 sent messages per conversation, then the paywall.
--    Enforced in the INSERT policy so the 101st message is refused by the DB.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'free_messages_remaining'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.free_messages_remaining(target_conversation_id uuid, target_sender_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select greatest(
    0,
    100 - (
      select count(*)::integer
      from public.direct_messages m
      where m.conversation_id = target_conversation_id
        and m.sender_id = target_sender_id
    )
  );
$$;

revoke all on function public.free_messages_remaining(uuid, uuid) from public, anon;
grant execute on function public.free_messages_remaining(uuid, uuid) to authenticated, service_role;

comment on function public.free_messages_remaining(uuid, uuid) is
  'How many of the 100 free messages a sender still has in a conversation. 0 means the permanent chat unlock (40 coins) is required to send.';

create index if not exists direct_messages_conversation_sender_idx
  on public.direct_messages (conversation_id, sender_id);

drop policy if exists "Conversation members can send direct messages" on public.direct_messages;

create policy "Conversation members can send direct messages"
  on public.direct_messages
  for insert
  with check (
    auth.uid() = sender_id
    and (
      -- Unlocked: full rights (media, voice, any length, unlimited count).
      public.can_send_direct_message(conversation_id, sender_id)
      or
      -- Free tier: text-only, 1..500 characters, relationship arm satisfied,
      -- and fewer than 100 messages already sent by this user in this chat.
      (
        public.can_send_free_message(conversation_id, sender_id)
        and media_url is null
        and char_length(coalesce(content, '')) between 1 and 500
        and public.free_messages_remaining(conversation_id, sender_id) > 0
      )
    )
  );

comment on table public.direct_messages is
  'Free tier: the first 100 messages a user sends in a conversation are free (text, <=500 chars). After that the permanent per-conversation unlock (40 coins) is required; it also removes the length cap and enables media/voice.';

commit;
