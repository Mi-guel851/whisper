-- 2026-11-18 — the allowance and feature contract the product now ships:
--
--   * New chats are a DAILY allowance on every tier — Free 5, Premium 50,
--     Gold 500 — instead of a monthly one. A granted conversation is still
--     permanent (chat_unlocks receipts are never removed); what refills is the
--     number of NEW conversations that can be opened in a day.
--   * The Public Feed is membership-sized: Free posts one photo and 650
--     characters, Premium and Gold post up to ten photos and write without a
--     character ceiling.
--   * Calls are a membership benefit, full stop. The legacy "earned mutual
--     streak" escape hatch is retired, so a Free account cannot place a call by
--     chatting for seven days.
--
-- Additive and idempotent: no purchase history, receipt or subscription row is
-- touched or deleted. Redefinitions only replace the functions named below.
begin;

/* ---------------------------------------------------------------------------
 * 1. The policy row.
 * ------------------------------------------------------------------------ */
update public.membership_policy p
   set policy = jsonb_set(
         jsonb_set(
           jsonb_set(
             jsonb_set(
               jsonb_set(
                 jsonb_set(
                   jsonb_set(p.policy,
                     '{version}', to_jsonb(2), true),
                   '{chat_unlock_window}', to_jsonb('calendar_day_utc'::text), true),
                 '{plans,gold,chat_unlocks}', to_jsonb(500), true),
               '{plans,premium,feed_photos}', to_jsonb(10), true),
             '{plans,gold,feed_photos}', to_jsonb(10), true),
           '{feed_text_characters}', jsonb_build_object('free', 650, 'premium', null, 'gold', null), true),
         '{limits,feed_post_characters}', to_jsonb(20000), true),
       updated_at = now()
 where p.singleton;

/* ---------------------------------------------------------------------------
 * 2. The daily new-chat ledger.
 *
 * One row per person per UTC day. `chat_unlocks` stays the PERMANENT receipt
 * (a conversation, once opened, never relocks); this table only counts how
 * many NEW ones today. Hints keep their monthly membership_usage counter.
 * ------------------------------------------------------------------------ */
create table if not exists public.membership_chat_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  chat_day date not null,
  chat_unlocks integer not null default 0 check (chat_unlocks >= 0),
  primary key (user_id, chat_day)
);
alter table public.membership_chat_days enable row level security;
revoke all on table public.membership_chat_days from public, anon, authenticated;
grant select, insert, update, delete on table public.membership_chat_days to service_role;
drop policy if exists "own chat day reads" on public.membership_chat_days;
create policy "own chat day reads" on public.membership_chat_days
  for select to authenticated using (user_id = auth.uid());

-- Carry a same-day Free count over only where it is already smaller than the
-- new ceiling; nothing is re-armed early and nothing is double-counted.
insert into public.membership_chat_days(user_id, chat_day, chat_unlocks)
select c.user_id, c.cycle_start, least(c.chat_unlocks, 5)
  from public.membership_free_cycles c
 where c.cycle_start = (now() at time zone 'utc')::date
on conflict (user_id, chat_day) do nothing;

/* ---------------------------------------------------------------------------
 * 3. What the client is told.
 *
 * cycle_start/cycle_end stay the MEMBERSHIP period (the hint allowance and
 * the "renews on" line), while chat_window/chat_reset_at describe the daily
 * new-chat window. feed_text_limit is null for Premium/Gold: no ceiling.
 * ------------------------------------------------------------------------ */
create or replace function public.membership_context(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c jsonb; p jsonb; v_chat integer:=0; v_hints integer:=0;
  v_day date := (now() at time zone 'utc')::date;
begin
  c:=public.membership_cycle(p_user);
  p:=public.membership_config()->'plans'->(c->>'tier');
  if (c->>'subscription_id') is not null then
    select hints into v_hints from public.membership_usage
      where subscription_id=(c->>'subscription_id')::uuid;
  end if;
  select chat_unlocks into v_chat from public.membership_chat_days
    where user_id=p_user and chat_day=v_day;
  return jsonb_build_object(
    'chat_unlocks',coalesce(v_chat,0),
    'hints',coalesce(v_hints,0),
    'chat_limit',(p->>'chat_unlocks')::integer,
    'hint_limit',(p->>'hints')::integer,
    'feed_photo_limit',(p->>'feed_photos')::integer,
    'feed_text_limit',nullif(public.membership_config()->'feed_text_characters'->>(c->>'tier'),'null')::integer,
    'chat_window','day',
    'chat_reset_at',(v_day + 1)::timestamp at time zone 'utc',
    'cycle_start',c->>'cycle_start',
    'cycle_end',c->>'cycle_end');
end $$;

/* ---------------------------------------------------------------------------
 * 4. Spending an allowance.
 *
 * Same lock order as before (wallet → account → usage), same natural keys, but
 * `chat_unlocks` now increments TODAY's row. The refusal code is the daily
 * one; `monthly_chat_limit` remains mapped in both clients for older servers.
 * ------------------------------------------------------------------------ */
create or replace function public.membership_consume(p_user uuid,p_kind text,p_amount integer default 1)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb; u jsonb; v_limit integer; v_used integer; c_key text;
  v_day date := (now() at time zone 'utc')::date;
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
  if v_used+p_amount>v_limit then
    return jsonb_build_object('allowed',false,
      'error',case when p_kind='hints' then 'monthly_hint_limit' else 'daily_chat_limit' end,
      'subscription_id',c->'subscription_id',
      'cycle_key',case when p_kind='chat_unlocks' then v_day::text else coalesce(c->>'subscription_id',c->>'cycle_start') end);
  end if;
  if p_kind='chat_unlocks' then
    insert into public.membership_chat_days(user_id,chat_day,chat_unlocks)
      values(p_user,v_day,p_amount)
      on conflict(user_id,chat_day) do update
        set chat_unlocks=public.membership_chat_days.chat_unlocks+excluded.chat_unlocks;
    c_key:=v_day::text;
  else
    if (c->>'subscription_id') is not null then
      update public.membership_usage set hints=hints+p_amount
        where subscription_id=(c->>'subscription_id')::uuid;
    end if;
    c_key:=coalesce(c->>'subscription_id',c->>'cycle_start');
  end if;
  return jsonb_build_object('allowed',true,'subscription_id',c->'subscription_id','cycle_key',c_key);
end $$;

/* ---------------------------------------------------------------------------
 * 4a. The receipt writer now speaks the daily refusal.
 *
 * It used to hard-code `monthly_chat_limit` when the allowance was spent. The
 * window is a day now, and both apps read the code to word the refusal (and to
 * offer the coin unlock), so it reports what membership_consume answered.
 * ------------------------------------------------------------------------ */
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
    if not p_allow_paid then
      return jsonb_build_object('success',false,'error',coalesce(r->>'error','daily_chat_limit'));
    end if;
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

/* ---------------------------------------------------------------------------
 * 4b. Starting a chat spends one of today's new-chat slots.
 *
 * This is the 2026-11-06 text-trial function with the trial removed. The trial
 * let a Free account open unlimited conversations and send ten texts in each,
 * which is precisely what a daily new-chat allowance is meant to bound: the
 * first message in a conversation the sender has no permanent receipt for now
 * spends one slot and buys the receipt. The 10-text counter is left in place
 * (nothing is deleted), it simply no longer bypasses the allowance — every
 * conversation that needs it now has a receipt on its first message.
 * ------------------------------------------------------------------------ */
create or replace function public.membership_enforce_chat_access() returns trigger
language plpgsql security definer set search_path='' as $$
declare r jsonb;
begin
  -- Preserve the existing service-import path. Every authenticated direct
  -- insert/RPC uses the same trigger; the client cannot set its own allowance.
  if auth.uid() is null then return new; end if;
  if auth.uid()<>new.sender_id or not public.is_conversation_participant(new.conversation_id) then
    raise exception 'Conversation not found' using errcode='42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.conversation_id::text || ':' || new.sender_id::text,0));
  -- Idempotent retries do not spend a second new chat.
  if new.client_id is not null and exists(select 1 from public.direct_messages
    where conversation_id=new.conversation_id and sender_id=new.sender_id and client_id=new.client_id) then
    return new;
  end if;
  if not exists(select 1 from public.chat_unlocks where user_id=new.sender_id and conversation_id=new.conversation_id) then
    r:=public.membership_grant_chat_unlock(new.sender_id,new.conversation_id,false);
    if not (r->>'success')::boolean then raise exception '%',r->>'error' using errcode='WH200'; end if;
  end if;
  if not public.membership_allow_request(new.sender_id,'direct_message',1000,86400) then
    raise exception 'Daily message safety limit reached. Try again tomorrow.' using errcode='WH201';
  end if;
  return new;
end $$;

/* ---------------------------------------------------------------------------
 * 5. The Public Feed's membership limits.
 *
 * Photos are tier-sized, exactly: Free 1, Premium 10, Gold 10. The old
 * "legacy verified keeps four" bump is retired with the policy that produced
 * it — a badge is not a gallery now, a membership is.
 * ------------------------------------------------------------------------ */
create or replace function public.membership_feed_photo_limit(p_user uuid) returns integer
language sql stable security definer set search_path='' as $$
  select (public.membership_config()->'plans'->public.membership_tier(p_user)->>'feed_photos')::integer
$$;

create or replace function public.membership_feed_text_limit(p_user uuid) returns integer
language sql stable security definer set search_path='' as $$
  select nullif(public.membership_config()->'feed_text_characters'->>public.membership_tier(p_user),'null')::integer
$$;

-- The table's own ceiling. Free is held to 650 by the guard below; this check
-- is the absolute maximum any plan (or an administrator) may store, so an
-- unlimited plan is still a bounded row.
do $$
begin
  alter table public.public_feed_posts drop constraint if exists public_feed_posts_body_length;
exception when others then null;
end $$;
do $$
begin
  if not exists (
    select 1 from public.public_feed_posts
    where not (char_length(body) between 1 and 20000)
  ) then
    alter table public.public_feed_posts
      add constraint public_feed_posts_body_length
      check (char_length(body) between 1 and 20000);
  end if;
end $$;

create or replace function public.membership_feed_text_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_limit integer;
begin
  -- Service-role writes are the sanctioned `/api/coins/feed-post` path, which
  -- enforces the same limit itself (it must know the numbers to word the
  -- refusal). Client writes are checked here so a patched client cannot skip
  -- the ceiling by inserting directly.
  if coalesce(auth.role(),'')='service_role' then return new; end if;
  if new.body is null then return new; end if;
  v_limit:=public.membership_feed_text_limit(new.author_id);
  if v_limit is not null and char_length(new.body)>v_limit then
    raise exception 'feed_text_limit' using errcode='WH206';
  end if;
  return new;
end $$;
drop trigger if exists membership_feed_text_limit on public.public_feed_posts;
create trigger membership_feed_text_limit before insert or update of body on public.public_feed_posts
  for each row execute function public.membership_feed_text_guard();

/* ---------------------------------------------------------------------------
 * 6. Calls are a membership benefit.
 *
 * start_call_log and conversation_call_eligibility both read this one
 * predicate. Retiring it here — rather than copying two long functions and
 * changing one line in each — keeps admission, the courtesy gate and the app's
 * lock state answering from the same source.
 * ------------------------------------------------------------------------ */
create or replace function public.conversation_calls_unlocked(p_conversation_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  -- Retired 2026-11-18. Kept as a function because both the call admission
  -- path and the eligibility reader call it; it is now always false, which
  -- makes calls strictly `membership_can_call`. Existing conversation_call_unlocks
  -- rows are preserved as history, not as permission.
  select false
$$;
comment on function public.conversation_calls_unlocked(uuid) is
  'Retired 2026-11-18: earned streak unlocks no longer admit calls. Calls require an active Premium or Gold membership.';

revoke all on function public.membership_feed_text_limit(uuid) from public, anon;
grant execute on function public.membership_feed_text_limit(uuid) to authenticated, service_role;
revoke all on function public.membership_feed_text_guard() from public, anon, authenticated;

notify pgrst,'reload schema';
commit;
