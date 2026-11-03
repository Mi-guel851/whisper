-- Whisper Free / Premium / Gold. Additive schema; replaces only the entitlement
-- RPCs named below. See docs/membership-rollout.md for the legacy contract and
-- rollback procedure. NEVER run a down migration that deletes purchase history.
begin;

create table if not exists public.membership_policy (
  singleton boolean primary key default true check (singleton),
  policy jsonb not null,
  updated_at timestamptz not null default now()
);
insert into public.membership_policy(singleton,policy) values (true, $policy$
{"version":1,"period_days":30,"free_cycle":"calendar_month_utc","hint_coin_cost":4,"chat_photo_coin_cost":10,"legacy_chat_coin_cost":40,"plans":{"free":{"name":"Free","price":0,"chat_unlocks":5,"hints":0,"feed_photos":1,"calls":false,"blue_eligible":false,"white_eligible":false},"premium":{"name":"Whisper Premium","price":800,"chat_unlocks":50,"hints":30,"feed_photos":4,"calls":true,"blue_eligible":true,"white_eligible":false},"gold":{"name":"Whisper Gold","price":2000,"chat_unlocks":150,"hints":90,"feed_photos":10,"calls":true,"blue_eligible":true,"white_eligible":true}},"verification":{"blue_activity_days":7,"white_activity_days":30},"limits":{"message_characters":500,"messages_per_day":1000,"photo_bytes":5242880,"feed_post_cooldown_seconds":120,"activity_min_message_characters":2,"activity_min_post_characters":20}}
$policy$::jsonb) on conflict (singleton) do nothing;

create table if not exists public.membership_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  current_subscription_id uuid,
  next_subscription_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.membership_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tier text not null check (tier in ('premium','gold')),
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  duration_days integer not null check (duration_days between 1 and 366),
  price_coins integer not null check (price_coins >= 0),
  purchase_kind text not null check (purchase_kind in ('new','renewal','upgrade')),
  request_key text not null check (char_length(request_key) between 8 and 128),
  previous_subscription_id uuid references public.membership_subscriptions(id),
  created_at timestamptz not null default now(),
  check (expires_at > starts_at),
  unique(user_id,request_key),
  unique(id,user_id)
);
do $$ begin
  alter table public.membership_accounts add constraint membership_current_subscription_fk
    foreign key (current_subscription_id,user_id) references public.membership_subscriptions(id,user_id);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.membership_accounts add constraint membership_next_subscription_fk
    foreign key (next_subscription_id,user_id) references public.membership_subscriptions(id,user_id);
exception when duplicate_object then null; end $$;
create index if not exists membership_subscriptions_user_period_idx
  on public.membership_subscriptions(user_id,starts_at desc);
create index if not exists membership_subscriptions_expiry_idx
  on public.membership_subscriptions(expires_at);

create table if not exists public.membership_usage (
  subscription_id uuid not null references public.membership_subscriptions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  chat_unlocks integer not null default 0 check (chat_unlocks >= 0),
  hints integer not null default 0 check (hints >= 0),
  primary key(subscription_id),
  foreign key(subscription_id,user_id) references public.membership_subscriptions(id,user_id)
);
create table if not exists public.membership_free_cycles (
  user_id uuid not null references auth.users(id) on delete cascade,
  cycle_start date not null,
  chat_unlocks integer not null default 0 check (chat_unlocks between 0 and 5),
  primary key(user_id,cycle_start)
);
create table if not exists public.membership_rate_windows (
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  window_start timestamptz not null,
  attempts integer not null default 0 check (attempts >= 0),
  primary key(user_id,action,window_start)
);

-- Existing permanent receipts are the authority. provenance is additive: old
-- receipts are NEVER deleted, expired, or counted against a new paid cycle.
alter table public.chat_unlocks add column if not exists source text not null default 'legacy_paid';
alter table public.chat_unlocks add column if not exists subscription_id uuid references public.membership_subscriptions(id);
alter table public.chat_unlocks add column if not exists cycle_key text;
alter table public.anonymous_sender_reveals add column if not exists source text not null default 'legacy_paid';
alter table public.anonymous_sender_reveals add column if not exists subscription_id uuid references public.membership_subscriptions(id);
alter table public.anonymous_sender_reveals add column if not exists cycle_key text;
alter table public.anonymous_sender_reveals add column if not exists coins_charged integer not null default 40;
do $$ begin
  alter table public.chat_unlocks add constraint chat_unlocks_source_check
    check(source in ('legacy_paid','legacy_existing','allowance','paid'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.anonymous_sender_reveals add constraint anonymous_reveals_source_check
    check(source in ('legacy_paid','allowance','paid'));
exception when duplicate_object then null; end $$;

-- Grandfather every pre-migration conversation, including previously free chat.
-- Both participants keep access; a reply must never suddenly consume a new slot.
insert into public.chat_unlocks(user_id,conversation_id,source)
select u.uid,c.id,'legacy_existing' from public.conversations c
cross join lateral (values(c.user_a),(c.user_b)) u(uid)
where u.uid is not null
on conflict(user_id,conversation_id) do nothing;

create table if not exists public.chat_photo_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  message_id uuid unique,
  client_id text check(client_id is null or char_length(client_id) between 1 and 128),
  asset_url text not null check(char_length(asset_url) between 1 and 2048),
  coins_charged integer not null check(coins_charged in (0,10)),
  tier text not null check(tier in ('free','premium','gold')),
  subscription_id uuid references public.membership_subscriptions(id),
  legacy_ledger_id uuid,
  created_at timestamptz not null default now(),
  unique(user_id,asset_url)
);
create unique index if not exists chat_photo_payments_request_key
  on public.chat_photo_payments(user_id,conversation_id,client_id) where client_id is not null;
do $$ begin
  alter table public.chat_photo_payments add constraint chat_photo_message_fk
    foreign key(message_id) references public.direct_messages(id) on delete set null;
exception when duplicate_object then null; end $$;

create table if not exists public.membership_activity_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_day date not null,
  first_source text not null check(first_source in ('direct_message','public_post','accepted_friend')),
  first_source_id uuid not null,
  message_count integer not null default 0,
  interaction_count integer not null default 0,
  qualified boolean not null default true,
  review_reason text,
  created_at timestamptz not null default now(),
  primary key(user_id,activity_day)
);
create index if not exists membership_activity_user_day_idx
  on public.membership_activity_days(user_id,activity_day desc);

-- RLS: own reads only; no client INSERT/UPDATE/DELETE, including via Realtime.
do $$ declare t text; begin
  foreach t in array array['membership_policy','membership_accounts','membership_subscriptions','membership_usage','membership_free_cycles','membership_rate_windows','chat_photo_payments','membership_activity_days'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from public,anon,authenticated',t);
    execute format('grant select on table public.%I to authenticated',t);
    execute format('grant select,insert,update,delete on table public.%I to service_role',t);
  end loop;
end $$;
drop policy if exists membership_read_policy on public.membership_policy;
drop policy if exists "membership_read_policy" on public.membership_policy;
create policy membership_read_policy on public.membership_policy for select to authenticated using(true);
do $$ declare t text; begin
  foreach t in array array['membership_accounts','membership_subscriptions','membership_usage','membership_free_cycles','chat_photo_payments','membership_activity_days'] loop
    execute format('drop policy if exists %I on public.%I','own membership reads',t);
    execute format('create policy %I on public.%I for select to authenticated using(user_id=auth.uid())','own membership reads',t);
  end loop;
end $$;
-- Usage windows are internal, not a public behavioural telemetry surface.
revoke select on public.membership_rate_windows from authenticated;

create or replace function public.membership_config() returns jsonb
language sql stable security definer set search_path='' as $$
  select policy from public.membership_policy where singleton
$$;
create or replace function public.membership_active_subscription(p_user uuid)
returns uuid language sql stable security definer set search_path='' as $$
  select s.id from public.membership_accounts a
    join public.membership_subscriptions s on s.user_id=a.user_id
   where a.user_id=p_user and s.id in (a.current_subscription_id,a.next_subscription_id)
     and s.starts_at<=now() and s.expires_at>now()
   order by case when s.id=a.current_subscription_id then 0 else 1 end
   limit 1
$$;
create or replace function public.membership_tier(p_user uuid) returns text
language sql stable security definer set search_path='' as $$
  select coalesce((select s.tier from public.membership_subscriptions s
    where s.id=public.membership_active_subscription(p_user)),'free')
$$;
create or replace function public.membership_cycle(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare s public.membership_subscriptions; v_start timestamptz; v_end timestamptz;
begin
  select sub.* into s from public.membership_subscriptions sub
    where sub.id=public.membership_active_subscription(p_user);
  if found then
    return jsonb_build_object('subscription_id',s.id,'tier',s.tier,'cycle_start',s.starts_at,'cycle_end',s.expires_at);
  end if;
  v_start:=date_trunc('month',now() at time zone 'utc');
  v_end:=v_start+interval '1 month';
  return jsonb_build_object('subscription_id',null,'tier','free','cycle_start',v_start,'cycle_end',v_end);
end $$;
create or replace function public.membership_ensure_usage(p_user uuid) returns void
language plpgsql security definer set search_path='' as $$
declare c jsonb:=public.membership_cycle(p_user);
begin
  if (c->>'subscription_id') is not null then
    insert into public.membership_usage(subscription_id,user_id)
      values((c->>'subscription_id')::uuid,p_user) on conflict do nothing;
  else
    insert into public.membership_free_cycles(user_id,cycle_start)
      values(p_user,(c->>'cycle_start')::timestamptz at time zone 'utc') on conflict do nothing;
  end if;
end $$;

create or replace function public.membership_context(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c jsonb:=public.membership_cycle(p_user); p jsonb; v_chat integer:=0; v_hints integer:=0;
begin
  p:=public.membership_config()->'plans'->(c->>'tier');
  if (c->>'subscription_id') is not null then
    select chat_unlocks,hints into v_chat,v_hints from public.membership_usage
      where subscription_id=(c->>'subscription_id')::uuid;
  else
    select chat_unlocks into v_chat from public.membership_free_cycles
      where user_id=p_user and cycle_start=(c->>'cycle_start')::timestamptz at time zone 'utc';
  end if;
  return jsonb_build_object('chat_unlocks',coalesce(v_chat,0),'hints',coalesce(v_hints,0),
    'chat_limit',(p->>'chat_unlocks')::integer,'hint_limit',(p->>'hints')::integer,
    'feed_photo_limit',(p->>'feed_photos')::integer,
    'cycle_start',c->>'cycle_start','cycle_end',c->>'cycle_end');
end $$;

-- All callers lock the wallet BEFORE the account and usage row. This order is
-- shared by purchases, hints, chat unlocks and photo sends. No read/write balance
-- arithmetic is exposed to a client. Natural receipts make retries idempotent.
create or replace function public.membership_consume(p_user uuid,p_kind text,p_amount integer default 1)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb; u jsonb; v_limit integer; v_used integer; c_key text;
begin
  if p_kind is null or p_kind not in ('chat_unlocks','hints') or p_amount is null or p_amount<>1 then
    raise exception 'invalid_allowance' using errcode='22023';
  end if;
  perform public.ensure_coin_wallet(p_user);
  perform 1 from public.coins where user_id=p_user for update;
  perform public.membership_ensure_usage(p_user);
  c:=public.membership_cycle(p_user); u:=public.membership_context(p_user);
  v_limit:=(u->>case when p_kind='chat_unlocks' then 'chat_limit' else 'hint_limit' end)::integer;
  v_used:=(u->>p_kind)::integer;
  c_key:=coalesce(c->>'subscription_id',c->>'cycle_start');
  if v_used+p_amount>v_limit then
    return jsonb_build_object('allowed',false,'error',case when p_kind='hints' then 'monthly_hint_limit' else 'monthly_chat_limit' end,
      'subscription_id',c->'subscription_id','cycle_key',c_key);
  end if;
  if (c->>'subscription_id') is not null then
    execute format('update public.membership_usage set %I=%I+$1 where subscription_id=$2',p_kind,p_kind)
      using p_amount,(c->>'subscription_id')::uuid;
  else
    update public.membership_free_cycles set chat_unlocks=chat_unlocks+p_amount
      where user_id=p_user and cycle_start=(c->>'cycle_start')::timestamptz at time zone 'utc';
  end if;
  return jsonb_build_object('allowed',true,'subscription_id',c->'subscription_id','cycle_key',c_key);
end $$;

create or replace function public.purchase_membership(p_tier text,p_request_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); v_price integer; v_days integer; v_balance integer;
  v_current public.membership_subscriptions; v_next public.membership_subscriptions;
  v_old_tier text; v_id uuid; v_start timestamptz; v_kind text; v_existing uuid;
begin
  if v_user is null then return jsonb_build_object('success',false,'error','unauthorized'); end if;
  if p_tier is null or p_tier not in ('premium','gold') or p_request_key is null
     or char_length(p_request_key) not between 8 and 128 then
    return jsonb_build_object('success',false,'error','invalid_arguments');
  end if;
  if public.user_is_banned(v_user) then return jsonb_build_object('success',false,'error','account_banned'); end if;
  v_price:=(public.membership_config()->'plans'->p_tier->>'price')::integer;
  v_days:=(public.membership_config()->>'period_days')::integer;
  perform public.ensure_coin_wallet(v_user);
  select balance into v_balance from public.coins where user_id=v_user for update;
  insert into public.membership_accounts(user_id) values(v_user) on conflict do nothing;
  perform 1 from public.membership_accounts where user_id=v_user for update;
  -- Lazy promotion: a manually purchased renewal becomes current at its start
  -- even if no maintenance sweep has run. No coins move here.
  update public.membership_accounts a
     set current_subscription_id=a.next_subscription_id,next_subscription_id=null,updated_at=now()
    from public.membership_subscriptions cur, public.membership_subscriptions nxt
   where a.user_id=v_user and a.current_subscription_id=cur.id and a.next_subscription_id=nxt.id
     and cur.expires_at<=now() and nxt.starts_at<=now() and nxt.expires_at>now();
  select id into v_existing from public.membership_subscriptions where user_id=v_user and request_key=p_request_key;
  if v_existing is not null then
    select tier into v_old_tier from public.membership_subscriptions where id=v_existing;
    if v_old_tier<>p_tier then return jsonb_build_object('success',false,'error','idempotency_conflict'); end if;
    return jsonb_build_object('success',true,'purchase_id',v_existing,'replayed',true,'coins_charged',0,'membership',public.my_membership());
  end if;
  select s.* into v_current from public.membership_subscriptions s
    where s.id=public.membership_active_subscription(v_user);
  select s.* into v_next from public.membership_accounts a join public.membership_subscriptions s
    on s.id=a.next_subscription_id where a.user_id=v_user and s.starts_at>now();
  v_start:=now(); v_kind:='new';
  if v_current.id is not null then
    if v_current.tier='gold' and p_tier='premium' then
      return jsonb_build_object('success',false,'error','downgrade_not_available');
    end if;
    if v_current.tier=p_tier then
      if v_next.id is not null then return jsonb_build_object('success',false,'error','renewal_already_scheduled'); end if;
      v_start:=v_current.expires_at; v_kind:='renewal';
    else v_kind:='upgrade'; end if;
  end if;
  update public.coins set balance=balance-v_price,updated_at=now()
    where user_id=v_user and balance>=v_price returning balance into v_balance;
  if v_balance is null then return jsonb_build_object('success',false,'error','insufficient_coins'); end if;
  insert into public.membership_subscriptions(user_id,tier,starts_at,expires_at,duration_days,price_coins,purchase_kind,request_key,previous_subscription_id)
    values(v_user,p_tier,v_start,v_start+make_interval(days=>v_days),v_days,v_price,v_kind,p_request_key,v_current.id)
    returning id into v_id;
  insert into public.membership_usage(subscription_id,user_id) values(v_id,v_user);
  insert into public.coin_transactions(user_id,transaction_type,amount,description,metadata)
    values(v_user,'spend',-v_price,v_kind||' membership: '||p_tier,
      jsonb_build_object('subscription_id',v_id,'request_key',p_request_key,'tier',p_tier,'manual',true));
  if v_kind='renewal' then
    update public.membership_accounts set next_subscription_id=v_id,updated_at=now() where user_id=v_user;
  else
    update public.membership_accounts set current_subscription_id=v_id,next_subscription_id=null,updated_at=now() where user_id=v_user;
  end if;
  return jsonb_build_object('success',true,'purchase_id',v_id,'replayed',false,'coins_charged',v_price,'membership',public.my_membership());
end $$;

create or replace function public.my_membership() returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); c jsonb; v_current uuid; v_next uuid;
begin
  if v_user is null then return jsonb_build_object('success',false,'error','unauthorized'); end if;
  perform public.ensure_coin_wallet(v_user);
  c:=public.membership_cycle(v_user);
  select current_subscription_id,next_subscription_id into v_current,v_next from public.membership_accounts where user_id=v_user;
  v_current:=public.membership_active_subscription(v_user);
  if v_next is not null and v_next=v_current then v_next:=null; end if;
  return jsonb_build_object('success',true,'tier',c->>'tier','balance',coalesce((select balance from public.coins where user_id=v_user),0),
    'policy',public.membership_config(),'subscription',public.membership_subscription_json(v_current),
    'next_subscription',public.membership_subscription_json(v_next),'usage',public.membership_context(v_user),
    'permanent_unlocks',(select count(*) from public.chat_unlocks where user_id=v_user),'server_time',now());
end $$;
create or replace function public.membership_subscription_json(p_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select case when s.id is null then null else jsonb_build_object('id',s.id,'tier',s.tier,
    'starts_at',s.starts_at,'expires_at',s.expires_at,'price_coins',s.price_coins,'purchase_kind',s.purchase_kind,
    'status',case when s.starts_at>now() then 'scheduled' when s.expires_at<=now() then 'expired'
      when s.id=public.membership_active_subscription(s.user_id) then 'active'
      else 'replaced' end) end
  from public.membership_subscriptions s where s.id=p_id
$$;

-- Permanent chat access: a receipt is never removed when a period ends.
create or replace function public.membership_grant_chat_unlock(p_user uuid,p_conversation uuid,p_allow_paid boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; v_balance integer; v_cost integer:=0; v_source text:='allowance';
begin
  perform public.ensure_coin_wallet(p_user);
  select balance into v_balance from public.coins where user_id=p_user for update;
  if exists(select 1 from public.chat_unlocks where user_id=p_user and conversation_id=p_conversation) then
    return jsonb_build_object('success',true,'replayed',true,'balance',v_balance,'coins_charged',0);
  end if;
  r:=public.membership_consume(p_user,'chat_unlocks');
  if not (r->>'allowed')::boolean then
    if not p_allow_paid then return jsonb_build_object('success',false,'error','monthly_chat_limit'); end if;
    v_cost:=(public.membership_config()->>'legacy_chat_coin_cost')::integer;
    update public.coins set balance=balance-v_cost,updated_at=now() where user_id=p_user and balance>=v_cost returning balance into v_balance;
    if v_balance is null then return jsonb_build_object('success',false,'error','insufficient_coins'); end if;
    v_source:='paid';
  end if;
  insert into public.chat_unlocks(user_id,conversation_id,source,subscription_id,cycle_key)
    values(p_user,p_conversation,v_source,(r->>'subscription_id')::uuid,r->>'cycle_key') on conflict do nothing;
  if v_cost>0 then
    insert into public.coin_transactions(user_id,transaction_type,amount,description,metadata)
      values(p_user,'spend',-v_cost,'Unlock Chat',jsonb_build_object('conversation_id',p_conversation,'permanent',true));
  end if;
  select balance into v_balance from public.coins where user_id=p_user;
  return jsonb_build_object('success',true,'replayed',false,'balance',v_balance,'coins_charged',v_cost);
end $$;
create or replace function public.unlock_private_chat(p_conversation_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.is_conversation_participant(p_conversation_id) then
    return jsonb_build_object('success',false,'error','unauthorized');
  end if;
  if public.user_is_banned(auth.uid()) then return jsonb_build_object('success',false,'error','account_banned'); end if;
  return public.membership_grant_chat_unlock(auth.uid(),p_conversation_id,false);
end $$;
create or replace function public.unlock_chat_with_coins(target_conversation_id uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare r jsonb;
begin
  if auth.uid() is null or not public.is_conversation_participant(target_conversation_id) then
    raise exception 'Conversation not found' using errcode='42501';
  end if;
  r:=public.membership_grant_chat_unlock(auth.uid(),target_conversation_id,true);
  if not (r->>'success')::boolean then raise exception '%',r->>'error' using errcode='22023'; end if;
  return (r->>'balance')::integer;
end $$;

create or replace function public.membership_enforce_chat_access() returns trigger
language plpgsql security definer set search_path='' as $$
declare r jsonb;
begin
  -- Service-side historical imports have no end-user JWT. Ordinary sends always
  -- acquire a permanent receipt, including sends from an unpatched client.
  if auth.uid() is not null and auth.uid()=new.sender_id then
    if not exists(select 1 from public.chat_unlocks where user_id=new.sender_id and conversation_id=new.conversation_id) then
      r:=public.membership_grant_chat_unlock(new.sender_id,new.conversation_id,false);
      if not (r->>'success')::boolean then raise exception '%',r->>'error' using errcode='WH200'; end if;
    end if;
    if not public.membership_allow_request(new.sender_id,'direct_message',1000,86400) then
      raise exception 'Daily message safety limit reached. Try again tomorrow.' using errcode='WH201';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists membership_chat_access on public.direct_messages;
create trigger membership_chat_access before insert on public.direct_messages
  for each row execute function public.membership_enforce_chat_access();

create or replace function public.membership_allow_request(p_user uuid,p_action text,p_limit integer,p_seconds integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_window timestamptz; n integer;
begin
  v_window:=to_timestamp(floor(extract(epoch from now())/p_seconds)*p_seconds);
  insert into public.membership_rate_windows(user_id,action,window_start,attempts)
    values(p_user,p_action,v_window,1)
    on conflict(user_id,action,window_start) do update set attempts=public.membership_rate_windows.attempts+1
    returning attempts into n;
  return n<=p_limit;
end $$;

-- Hints: included allowance first, then four coins. Existing receipts win even
-- when metadata is no longer available, the account is Free, or the app restarts.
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
    if v_balance is null then raise exception 'You need 4 coins to unlock this hint.' using errcode='22023'; end if;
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
create or replace function public.reveal_sender_with_coins(target_message_id uuid) returns integer
language sql security definer set search_path='' as $$ select public.unlock_hint_with_coins(target_message_id) $$;

-- Atomic photo authorization + payment + message. The before/after triggers
-- below also cover direct PostgREST inserts, so omitting the RPC is not a bypass.
create or replace function public.membership_prepare_chat_photo(p_user uuid,p_conversation uuid,p_asset text,p_client_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_balance integer; v_cost integer:=0; v_tier text; v_ledger uuid; r record; v_unlock jsonb;
begin
  if p_asset is null or char_length(p_asset) not between 1 and 2048 or not public.cloudinary_asset_owned_by(p_asset,p_user) then
    raise exception 'That photo isn’t yours.' using errcode='42501';
  end if;
  perform public.ensure_coin_wallet(p_user);
  select balance into v_balance from public.coins where user_id=p_user for update;
  if not exists(select 1 from public.chat_unlocks where user_id=p_user and conversation_id=p_conversation) then
    v_unlock:=public.membership_grant_chat_unlock(p_user,p_conversation,false);
    if not (v_unlock->>'success')::boolean then raise exception '%',v_unlock->>'error' using errcode='WH200'; end if;
  end if;
  if not public.can_send_direct_message(p_conversation,p_user) then raise exception 'Conversation is not unlocked.' using errcode='42501'; end if;
  select * into r from public.chat_photo_payments where user_id=p_user
    and (asset_url=p_asset or (p_client_id is not null and conversation_id=p_conversation and client_id=p_client_id)) limit 1;
  if found then
    if r.asset_url<>p_asset then raise exception 'idempotency_conflict' using errcode='22023'; end if;
    return jsonb_build_object('id',r.id,'message_id',r.message_id,'coins_charged',r.coins_charged,'replayed',true);
  end if;
  if not public.membership_allow_request(p_user,'chat_photo',60,3600) then raise exception 'Please slow down.' using errcode='WH201'; end if;
  v_tier:=public.membership_tier(p_user);
  -- Compatibility with the old charge-then-insert client. Consume its existing
  -- ledger entry rather than charging a second time for the same pending photo.
  select t.id into v_ledger from public.coin_transactions t where t.user_id=p_user and t.transaction_type='spend'
    and t.amount=-10 and t.description='Send photo' and t.metadata->>'conversation_id'=p_conversation::text
    and not exists(select 1 from public.chat_photo_payments q where q.legacy_ledger_id=t.id)
    order by t.created_at limit 1;
  if v_ledger is not null then v_cost:=10;
  elsif v_tier='free' then
    v_cost:=(public.membership_config()->>'chat_photo_coin_cost')::integer;
    update public.coins set balance=balance-v_cost,updated_at=now() where user_id=p_user and balance>=v_cost returning balance into v_balance;
    if v_balance is null then raise exception 'You need 10 coins to send a photo, or choose Premium.' using errcode='WH202'; end if;
  end if;
  insert into public.chat_photo_payments(user_id,conversation_id,client_id,asset_url,coins_charged,tier,subscription_id,legacy_ledger_id)
    values(p_user,p_conversation,p_client_id,p_asset,v_cost,v_tier,public.membership_active_subscription(p_user),v_ledger) returning id into v_id;
  if v_cost>0 and v_ledger is null then
    insert into public.coin_transactions(user_id,transaction_type,amount,description,metadata)
      values(p_user,'spend',-v_cost,'Send photo',jsonb_build_object('conversation_id',p_conversation,'photo_payment_id',v_id));
  end if;
  return jsonb_build_object('id',v_id,'message_id',null,'coins_charged',v_cost,'replayed',false);
end $$;
create or replace function public.membership_photo_before_send() returns trigger
language plpgsql security definer set search_path='' as $$
declare r jsonb;
begin
  if new.image_path is not null and auth.uid()=new.sender_id then
    if new.client_id is null then new.client_id:=gen_random_uuid()::text; end if;
    r:=public.membership_prepare_chat_photo(new.sender_id,new.conversation_id,new.image_path,new.client_id);
    if (r->>'message_id') is not null then raise exception 'This photo was already sent.' using errcode='22023'; end if;
  end if;
  return new;
end $$;
create or replace function public.membership_photo_after_send() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.image_path is not null then
    update public.chat_photo_payments set message_id=new.id where user_id=new.sender_id and asset_url=new.image_path and message_id is null;
  end if;
  return new;
end $$;
drop trigger if exists membership_photo_before_send on public.direct_messages;
create trigger membership_photo_before_send before insert on public.direct_messages
  for each row execute function public.membership_photo_before_send();
drop trigger if exists membership_photo_after_send on public.direct_messages;
create trigger membership_photo_after_send after insert on public.direct_messages
  for each row execute function public.membership_photo_after_send();

create or replace function public.send_chat_photo(p_conversation_id uuid,p_asset_url text,p_client_id uuid,p_caption text default null,p_reply_to uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); r jsonb; m public.direct_messages;
begin
  if v_user is null or p_client_id is null then raise exception 'Not authenticated' using errcode='42501'; end if;
  if char_length(coalesce(p_caption,''))>500 then raise exception 'Keep captions under 500 characters.' using errcode='22023'; end if;
  -- Serialize retries before the receipt lookup. The wallet lock is first.
  perform public.ensure_coin_wallet(v_user);
  perform 1 from public.coins where user_id=v_user for update;
  r:=public.membership_prepare_chat_photo(v_user,p_conversation_id,p_asset_url,p_client_id::text);
  if (r->>'message_id') is not null then
    select * into m from public.direct_messages where id=(r->>'message_id')::uuid;
    return jsonb_build_object('success',true,'replayed',true,'message',to_jsonb(m),'balance',(select balance from public.coins where user_id=v_user));
  end if;
  insert into public.direct_messages(conversation_id,sender_id,content,reply_to_id,image_path,is_view_once,client_id)
    values(p_conversation_id,v_user,nullif(trim(coalesce(p_caption,'')),''),p_reply_to,p_asset_url,true,p_client_id::text) returning * into m;
  update public.conversations set last_message_at=now(),last_message_sender_id=v_user where id=p_conversation_id;
  return jsonb_build_object('success',true,'replayed',false,'message',to_jsonb(m),'coins_charged',(r->>'coins_charged')::integer,
    'balance',(select balance from public.coins where user_id=v_user));
end $$;
create or replace function public.spend_coins_for_image(target_conversation_id uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare v_balance integer;
begin
  if auth.uid() is null or not public.is_conversation_participant(target_conversation_id) then raise exception 'Conversation not found'; end if;
  perform public.ensure_coin_wallet(auth.uid());
  select balance into v_balance from public.coins where user_id=auth.uid() for update;
  if public.membership_tier(auth.uid())<>'free' then return v_balance; end if;
  update public.coins set balance=balance-10,updated_at=now() where user_id=auth.uid() and balance>=10 returning balance into v_balance;
  if v_balance is null then raise exception 'You need 10 coins to send a photo.'; end if;
  insert into public.coin_transactions(user_id,transaction_type,amount,description,metadata)
    values(auth.uid(),'spend',-10,'Send photo',jsonb_build_object('conversation_id',target_conversation_id));
  return v_balance;
end $$;

-- Preserve the old RPC signature, but voice notes are free on every tier.
create or replace function public.send_voice_note(target_conversation_id uuid,storage_path text,duration_ms integer,waveform jsonb,mime_type text,caption text default null,reply_to uuid default null,view_once boolean default true)
returns public.direct_messages language plpgsql security definer set search_path='' as $$
declare m public.direct_messages;
begin
  if auth.uid() is null or not public.is_conversation_participant(target_conversation_id) then raise exception 'Conversation not found'; end if;
  if storage_path is null or split_part(storage_path,'/',1)<>target_conversation_id::text then raise exception 'Invalid audio path'; end if;
  if duration_ms is null or duration_ms not between 1 and 120000 or char_length(coalesce(caption,''))>500
    or char_length(coalesce(waveform::text,''))>16000 or mime_type not in ('audio/webm','audio/ogg','audio/mp4','audio/aac','audio/mpeg','audio/wav') then
    raise exception 'Invalid voice note' using errcode='22023';
  end if;
  insert into public.direct_messages(conversation_id,sender_id,content,reply_to_id,audio_path,audio_duration_ms,audio_waveform,audio_mime,is_view_once)
    values(target_conversation_id,auth.uid(),nullif(trim(coalesce(caption,'')),''),reply_to,storage_path,duration_ms,waveform,mime_type,true) returning * into m;
  update public.conversations set last_message_at=now(),last_message_sender_id=auth.uid() where id=target_conversation_id;
  return m;
end $$;

-- The old gallery stopped at index 3. Gold needs indexes 1..9 (root is 0).
-- Add a stable row id for replacement-aware counting; existing rows are kept.
alter table public.public_feed_post_photos add column if not exists id uuid not null default gen_random_uuid();
create unique index if not exists public_feed_post_photos_id_key on public.public_feed_post_photos(id);
alter table public.public_feed_post_photos drop constraint if exists public_feed_post_photos_image_index_check;
do $$ begin
  alter table public.public_feed_post_photos add constraint public_feed_post_photos_image_index_check check(image_index between 1 and 9);
exception when duplicate_object then null; end $$;

-- Feed attachments are included. Legacy verified accounts retain four photos
-- until their existing paid badge expiry; Gold always gets ten, never 10+4.
create or replace function public.membership_feed_photo_limit(p_user uuid) returns integer
language plpgsql stable security definer set search_path='' as $$
declare n integer;
begin
  n:=(public.membership_config()->'plans'->public.membership_tier(p_user)->>'feed_photos')::integer;
  if exists(select 1 from public.profiles where id=p_user and is_verified and verification_expires_at>now()) then n:=greatest(n,4); end if;
  return n;
end $$;
create or replace function public.membership_feed_root_limit() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' or new.image_path is distinct from old.image_path then
    if new.image_path is not null and public.membership_feed_photo_limit(new.author_id)<1 then
      raise exception 'feed_photo_limit' using errcode='WH203';
    end if;
  end if;
  return new;
end $$;
create or replace function public.membership_feed_gallery_limit() returns trigger language plpgsql security definer set search_path='' as $$
declare v_author uuid; n integer;
begin
  select author_id into v_author from public.public_feed_posts where id=new.post_id;
  select count(*) into n from public.public_feed_post_photos where post_id=new.post_id and id is distinct from new.id;
  if exists(select 1 from public.public_feed_posts where id=new.post_id and image_path is not null) then n:=n+1; end if;
  if n+1>public.membership_feed_photo_limit(v_author) then raise exception 'feed_photo_limit' using errcode='WH203'; end if;
  return new;
end $$;
drop trigger if exists membership_feed_root_limit on public.public_feed_posts;
create trigger membership_feed_root_limit before insert or update of image_path on public.public_feed_posts
  for each row execute function public.membership_feed_root_limit();
drop trigger if exists membership_feed_gallery_limit on public.public_feed_post_photos;
create trigger membership_feed_gallery_limit before insert or update of image_path,post_id on public.public_feed_post_photos
  for each row execute function public.membership_feed_gallery_limit();
create or replace function public.membership_can_attempt_chat(p_conversation uuid,p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.conversations x where x.id=p_conversation and p_user in (x.user_a,x.user_b)
    and not public.user_is_banned(p_user)
    and not exists(select 1 from public.blocked_users b where (b.user_id=x.user_a and b.blocked_user_id=x.user_b) or (b.user_id=x.user_b and b.blocked_user_id=x.user_a)))
$$;
create or replace function public.membership_can_call(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select (public.membership_config()->'plans'->public.membership_tier(p_user)->>'calls')::boolean
$$;

-- Server-only activity evidence. No RPC accepts a date, day count or user id
-- from a client. Passive opens, refreshes, impressions and reports never count.
create or replace function public.membership_record_activity(p_user uuid,p_source text,p_source_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare v_valid boolean:=false; v_message boolean:=false;
begin
  if p_user is null or public.user_is_banned(p_user) then return; end if;
  if p_source='direct_message' then
    select exists(select 1 from public.direct_messages where id=p_source_id and sender_id=p_user
      and (char_length(trim(coalesce(content,'')))>=2 or audio_duration_ms>=2000)),true into v_valid,v_message
      from public.direct_messages where id=p_source_id and sender_id=p_user;
    v_valid:=coalesce(v_valid,false);
  elsif p_source='public_post' then
    select exists(select 1 from public.public_feed_posts where id=p_source_id and author_id=p_user
      and not hidden and char_length(trim(body))>=20) into v_valid;
  elsif p_source='accepted_friend' then
    select exists(select 1 from public.friend_requests where id=p_source_id and status='accepted'
      and p_user in (sender_id,receiver_id)) into v_valid;
  end if;
  if not coalesce(v_valid,false) then return; end if;
  insert into public.membership_activity_days(user_id,activity_day,first_source,first_source_id,message_count,interaction_count)
    values(p_user,(now() at time zone 'utc')::date,p_source,p_source_id,case when v_message then 1 else 0 end,case when v_message then 0 else 1 end)
    on conflict(user_id,activity_day) do update set
      message_count=least(1000,public.membership_activity_days.message_count+case when v_message then 1 else 0 end),
      interaction_count=least(1000,public.membership_activity_days.interaction_count+case when v_message then 0 else 1 end);
end $$;
create or replace function public.membership_activity_message() returns trigger language plpgsql security definer set search_path='' as $$
begin perform public.membership_record_activity(new.sender_id,'direct_message',new.id); return new; end $$;
create or replace function public.membership_activity_post() returns trigger language plpgsql security definer set search_path='' as $$
begin perform public.membership_record_activity(new.author_id,'public_post',new.id); return new; end $$;
create or replace function public.membership_activity_friend() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status='accepted' and old.status is distinct from new.status then
    perform public.membership_record_activity(new.sender_id,'accepted_friend',new.id);
    perform public.membership_record_activity(new.receiver_id,'accepted_friend',new.id);
  end if;
  return new;
end $$;
drop trigger if exists membership_activity_message on public.direct_messages;
create trigger membership_activity_message after insert on public.direct_messages for each row execute function public.membership_activity_message();
drop trigger if exists membership_activity_post on public.public_feed_posts;
create trigger membership_activity_post after insert on public.public_feed_posts for each row execute function public.membership_activity_post();
drop trigger if exists membership_activity_friend on public.friend_requests;
create trigger membership_activity_friend after update of status on public.friend_requests for each row execute function public.membership_activity_friend();

-- Least privilege: internal mutators cannot be called with someone else's id.
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('membership_consume','membership_grant_chat_unlock','membership_prepare_chat_photo','membership_record_activity','membership_ensure_usage','membership_allow_request','membership_enforce_chat_access','membership_photo_before_send','membership_photo_after_send','membership_feed_root_limit','membership_feed_gallery_limit','membership_activity_message','membership_activity_post','membership_activity_friend') loop
    execute format('revoke all on function %s from public,anon,authenticated',f.sig);
  end loop;
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('membership_config','membership_tier','membership_active_subscription','membership_cycle','membership_context','membership_subscription_json','membership_feed_photo_limit','membership_can_call','membership_can_attempt_chat') loop
    execute format('revoke all on function %s from public,anon',f.sig);
    execute format('grant execute on function %s to authenticated,service_role',f.sig);
  end loop;
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('purchase_membership','my_membership','unlock_private_chat','unlock_chat_with_coins','unlock_hint_with_coins','reveal_sender_with_coins','send_chat_photo','spend_coins_for_image','send_voice_note') loop
    execute format('revoke all on function %s from public,anon',f.sig);
    execute format('grant execute on function %s to authenticated',f.sig);
  end loop;
end $$;

-- Cross-device membership sync. Realtime still applies the own-read RLS policies
-- above; no internal mutator or service credential is exposed to a client.
do $$ declare t text; begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    foreach t in array array['membership_accounts','membership_subscriptions','membership_usage'] loop
      begin
        execute format('alter publication supabase_realtime add table public.%I',t);
      exception when duplicate_object then null; end;
    end loop;
  end if;
end $$;

notify pgrst,'reload schema';
commit;
