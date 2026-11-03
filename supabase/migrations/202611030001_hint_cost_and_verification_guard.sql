-- Whisper Hint Unlock Pricing (40 coins) + Verified Badge Application Guard
-- 1. Updates singleton membership_policy hint_coin_cost from 4 -> 40 coins.
-- 2. Updates unlock_hint_with_coins insufficient-balance message to format the
--    configured policy cost ('You need 40 coins to unlock this hint.').
-- 3. Tightens apply_member_verification so holders of an active badge cannot
--    submit a redundant application and every eligibility requirement is
--    enforced atomically before insert.

begin;

insert into public.membership_policy(singleton, policy) values (true, $${
  "period_days": 30,
  "chat_unlock_coin_cost": 40,
  "hint_coin_cost": 40,
  "chat_photo_coin_cost": 10,
  "plans": {
    "free":    { "price": 0,    "chat_unlocks": 5,   "hints": 0,  "feed_photos": 1,  "chat_photos_free": false, "calls": false, "badge": null    },
    "premium": { "price": 800,  "chat_unlocks": 50,  "hints": 30, "feed_photos": 4,  "chat_photos_free": true,  "calls": true,  "badge": "blue"  },
    "gold":    { "price": 2000, "chat_unlocks": 150, "hints": 90, "feed_photos": 10, "chat_photos_free": true,  "calls": true,  "badge": "white" }
  },
  "verification": {
    "blue_activity_days": 7,
    "white_activity_days": 30,
    "qualified_day_min_events": 2
  }
}$$::jsonb)
on conflict (singleton) do update
  set policy = jsonb_set(public.membership_policy.policy, '{hint_coin_cost}', '40'::jsonb, true),
      updated_at = now();

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'unlock_hint_with_coins'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.unlock_hint_with_coins(target_message_id uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); v_balance integer; r jsonb; v_cost integer:=0; v_source text:='allowance'; v_sub uuid; v_cycle text;
begin
  if v_user is null or not exists(select 1 from public.messages where id=target_message_id and recipient_id=v_user) then
    raise exception 'Message not found' using errcode='42501';
  end if;
  perform public.ensure_coin_wallet(v_user);
  select balance into v_balance from public.coins where user_id=v_user for update;
  if exists(select 1 from public.anonymous_sender_reveals where user_id=v_user and message_id=target_message_id) then return v_balance; end if;
  if not exists(select 1 from public.anonymous_hint_metadata where message_id=target_message_id
    and (country is not null or region is not null or device is not null or browser is not null)) then
    raise exception 'No reliable hint is available for this whisper.' using errcode='22023';
  end if;
  if not public.membership_allow_request(v_user,'hint_unlock',60,60) then raise exception 'Please slow down.' using errcode='WH201'; end if;
  r:=public.membership_consume(v_user,'hints');
  v_sub:=(r->>'subscription_id')::uuid; v_cycle:=r->>'cycle_key';
  if not (r->>'allowed')::boolean then
    v_cost:=(public.membership_config()->>'hint_coin_cost')::integer; v_source:='paid';
    update public.coins set balance=balance-v_cost,updated_at=now() where user_id=v_user and balance>=v_cost returning balance into v_balance;
    if v_balance is null then raise exception 'You need % coins to unlock this hint.', v_cost using errcode='22023'; end if;
  end if;
  insert into public.anonymous_sender_reveals(user_id,message_id,source,subscription_id,cycle_key,coins_charged)
    values(v_user,target_message_id,v_source,v_sub,v_cycle,v_cost);
  if v_cost>0 then
    insert into public.coin_transactions(user_id,transaction_type,amount,description,metadata)
      values(v_user,'spend',-v_cost,'Unlock Hint',jsonb_build_object('message_id',target_message_id,'permanent',true));
  end if;
  select balance into v_balance from public.coins where user_id=v_user;
  return v_balance;
end $$;
revoke all on function public.unlock_hint_with_coins(uuid) from public,anon;
grant execute on function public.unlock_hint_with_coins(uuid) to authenticated;

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'apply_member_verification'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.apply_member_verification(p_badge text,p_request_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); e jsonb; v_id uuid;
begin
  if v_user is null then return jsonb_build_object('success',false,'error','unauthorized'); end if;
  if p_badge is null or p_badge not in ('blue','white') or p_request_key is null or char_length(p_request_key) not between 8 and 128 then
    return jsonb_build_object('success',false,'error','invalid_arguments');
  end if;
  perform 1 from public.profiles where id=v_user for update;
  select id into v_id from public.verification_applications where user_id=v_user and request_key=p_request_key;
  if v_id is not null then return jsonb_build_object('success',true,'application_id',v_id,'replayed',true); end if;
  if exists(select 1 from public.verification_applications where user_id=v_user and status='pending') then
    return jsonb_build_object('success',false,'error','already_pending');
  end if;
  if public.verification_badge_valid(v_user,p_badge)
     or (p_badge='blue' and public.membership_badge_type(v_user) in ('blue','legacy_blue','white')) then
    return jsonb_build_object('success',false,'error','already_verified');
  end if;
  e:=public.verification_eligibility(v_user,p_badge);
  if coalesce((e->>'eligible')::boolean,false) is not true
     or coalesce((e->>'active_membership')::boolean,false) is not true
     or coalesce((e->>'activity_days')::integer,0) < coalesce((e->>'required_activity_days')::integer,7)
     or coalesce((e->>'no_previous_bans')::boolean,false) is not true
     or coalesce((e->>'no_confirmed_violations')::boolean,false) is not true then
    return jsonb_build_object('success',false,'error','not_eligible','eligibility',e);
  end if;
  insert into public.verification_applications(user_id,status,amount_paid,auto_renew,badge_type,is_legacy,membership_subscription_id,eligibility_snapshot,request_key)
    values(v_user,'pending',0,false,p_badge,false,public.membership_active_subscription(v_user),e,p_request_key) returning id into v_id;
  return jsonb_build_object('success',true,'application_id',v_id,'status','pending','coins_charged',0);
end $$;
revoke all on function public.apply_member_verification(text,text) from public,anon;
grant execute on function public.apply_member_verification(text,text) to authenticated;

notify pgrst,'reload schema';
commit;
