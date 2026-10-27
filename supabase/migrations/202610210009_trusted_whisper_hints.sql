-- Verified *source*, not verified identity: only the web send handler's service
-- role can write coarse hint observations. Old client-written sender_* columns
-- are untrusted and are never used for new paid results. No IP, raw UA, city,
-- device ID, fingerprint or sender account identifier is stored here.
begin;
create table if not exists public.anonymous_hint_metadata (
  message_id uuid primary key references public.messages(id) on delete cascade,
  country text,
  region text,
  device text,
  browser text,
  location_source text not null check (location_source in ('vercel-edge','unavailable')),
  device_source text not null check (device_source in ('request-user-agent','client-reported','unavailable')),
  captured_at timestamptz not null default now(),
  constraint anonymous_hint_country_length check (length(country) <= 80),
  constraint anonymous_hint_region_length check (length(region) <= 24),
  constraint anonymous_hint_device_length check (length(device) <= 40),
  constraint anonymous_hint_browser_length check (length(browser) <= 40)
);
alter table public.anonymous_hint_metadata enable row level security;
revoke all on public.anonymous_hint_metadata from public, anon, authenticated;
grant select, insert on public.anonymous_hint_metadata to service_role;

-- Retire the forgeable client-write path. Legacy app versions may still submit
-- sender_* fields; discard them rather than rejecting the entire message. These
-- fields are NOT a trusted fallback when no metadata exists for an old whisper.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'whisper_discard_client_sender_context'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.whisper_discard_client_sender_context()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.sender_country := null;
  new.sender_state := null;
  new.sender_city := null;
  new.sender_device := null;
  new.sender_user_id := null;
  new.sender_username := null;
  new.sender_email_name := null;
  return new;
end $$;
drop trigger if exists whisper_discard_client_sender_context on public.messages;
create trigger whisper_discard_client_sender_context
  before insert on public.messages for each row
  execute function public.whisper_discard_client_sender_context();
-- No UPDATE of sender context, even on deployments with broad legacy grants.
-- Recipient read-state is the only currently supported client-side UPDATE.
revoke update on public.messages from public, anon, authenticated;

-- Table-level REVOKE alone leaves legacy column-level SELECT/UPDATE grants
-- intact. Remove both kinds, including future sender_* additions. Only the
-- existing six inbox fields may be projected and only is_read updated.
revoke select on public.messages from public, anon, authenticated;
do $$ declare cols text; begin
  select string_agg(format('%I', column_name), ', ' order by ordinal_position) into cols
    from information_schema.columns where table_schema = 'public' and table_name = 'messages';
  if cols is null then raise exception 'messages columns not found'; end if;
  execute format('revoke select (%1$s), update (%1$s) on public.messages from public, anon, authenticated', cols);
end $$;
grant select (id, recipient_id, message, image_url, created_at, is_read)
  on public.messages to anon, authenticated;
grant update (is_read) on public.messages to authenticated;

-- A non-sensitive status read prevents charging when no meaningful observation
-- is available. It returns NO context and only rows the caller received.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'whisper_hint_availability'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.whisper_hint_availability(p_message_ids uuid[])
returns table (message_id uuid, can_unlock boolean, unlocked boolean)
language sql stable security definer set search_path = '' as $$
  select m.id,
    exists (select 1 from public.anonymous_hint_metadata h
      where h.message_id = m.id and (h.country is not null or h.region is not null
        or h.device is not null or h.browser is not null)),
    exists (select 1 from public.anonymous_sender_reveals r
      where r.message_id = m.id and r.user_id = auth.uid())
  from public.messages m
  where m.recipient_id = auth.uid()
    and m.id = any((coalesce(p_message_ids, '{}'::uuid[]))[1:200])
$$;
revoke all on function public.whisper_hint_availability(uuid[]) from public, anon;
grant execute on function public.whisper_hint_availability(uuid[]) to authenticated;

-- The wallet row is locked BEFORE checking the receipt. Concurrent requests
-- from one account now serialize: the second sees the first receipt and returns
-- its balance without a second charge or an avoidable unique-violation error.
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
returns integer language plpgsql security definer set search_path = '' as $$
declare v_balance integer;
begin
  if auth.uid() is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if not exists (select 1 from public.messages m
    where m.id = target_message_id and m.recipient_id = auth.uid()) then
    raise exception 'Message not found' using errcode = '42501';
  end if;
  perform public.ensure_coin_wallet(auth.uid());
  select balance into v_balance from public.coins where user_id = auth.uid() for update;
  if exists (select 1 from public.anonymous_sender_reveals r
    where r.message_id = target_message_id and r.user_id = auth.uid()) then
    return v_balance;
  end if;
  if not exists (select 1 from public.anonymous_hint_metadata h
    where h.message_id = target_message_id
      and (h.country is not null or h.region is not null
        or h.device is not null or h.browser is not null)) then
    raise exception 'No reliable hint is available for this whisper.' using errcode = '22023';
  end if;
  update public.coins set balance = balance - 40, updated_at = now()
    where user_id = auth.uid() and balance >= 40 returning balance into v_balance;
  if v_balance is null then
    raise exception 'You need 40 coins to unlock this hint.' using errcode = '22023';
  end if;
  insert into public.anonymous_sender_reveals (user_id, message_id)
    values (auth.uid(), target_message_id);
  insert into public.coin_transactions (user_id, transaction_type, amount, description, metadata)
    values (auth.uid(), 'spend', -40, 'Unlock Hint',
      jsonb_build_object('message_id', target_message_id));
  return v_balance;
end $$;
revoke all on function public.unlock_hint_with_coins(uuid) from public, anon;
grant execute on function public.unlock_hint_with_coins(uuid) to authenticated;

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
returns integer language sql security definer set search_path = '' as $$
  select public.unlock_hint_with_coins(target_message_id)
$$;
revoke all on function public.reveal_sender_with_coins(uuid) from public, anon;
grant execute on function public.reveal_sender_with_coins(uuid) to authenticated;

-- Preserve the existing RPC name while expanding its result with provenance.
-- Old paid rows without trusted metadata show unavailable, never unverified
-- client-supplied country as if it had come from an observed IP.
drop function if exists public.whisper_hints_for(uuid[]);
create function public.whisper_hints_for(p_message_ids uuid[])
returns table (message_id uuid, sender_country text, sender_state text,
  sender_city text, sender_device text, sent_at timestamptz,
  location_source text, device_source text)
language sql stable security definer set search_path = '' as $$
  select m.id, h.country, h.region, null::text,
    nullif(concat_ws(' • ', h.device, h.browser), ''), m.created_at,
    coalesce(h.location_source, 'unavailable'),
    coalesce(h.device_source, 'unavailable')
  from public.messages m
  join public.anonymous_sender_reveals r on r.message_id = m.id
    and r.user_id = auth.uid()
  left join public.anonymous_hint_metadata h on h.message_id = m.id
  where m.recipient_id = auth.uid()
    and m.id = any((coalesce(p_message_ids, '{}'::uuid[]))[1:200])
$$;
revoke all on function public.whisper_hints_for(uuid[]) from public, anon;
grant execute on function public.whisper_hints_for(uuid[]) to authenticated;

-- The previous hardening migration narrowed messages. Assert that remains true
-- rather than swallowing an error and publishing private sender columns again.
do $$ begin
  if exists (select 1 from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='messages') then
    alter publication supabase_realtime drop table public.messages;
    alter publication supabase_realtime add table public.messages
      (id, recipient_id, message, image_url, created_at, is_read);
  end if;
end $$;
commit;
