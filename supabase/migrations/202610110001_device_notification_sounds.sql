-- Per-device notification sound choices (built-in sounds only).
--
-- WHY THIS EXISTS
--
-- Android fixes a channel's sound when the channel is created, and background
-- pushes are routed by channel id. The app creates one channel per category and
-- sound (`<stem>_<sound>_v2`). For a background push to use the sound a user
-- chose, the sender has to know that choice for each device, so it is stored on
-- the device's token row, the same way message_preview is.
--
-- WHAT IS STORED
--
-- A JSON object of category -> built-in sound key, for example
--   {"message":"ring_burst","call":"whisper_chime"}
-- Allowed categories: message, call, friend_request, feed.
-- Allowed sounds:     whisper_chime, ring_burst, send_snap, silent.
-- Imported files are never stored here. Android cannot play them in a channel.
--
-- WHO MAY WRITE IT
--
-- Only set_device_notification_sounds, and only for a token the caller owns.
-- There is no insert/update policy for clients, as in 202608230001. A token that
-- changes owner resets to '{}' (the default channels) in both registration
-- functions, so the new account must choose again. A plain re-register by the
-- same account keeps its choice, as message_preview does.
--
-- Additive and re-runnable. The two registration functions are redefined with
-- the body they had in 202610100001 plus the owner reset, and nothing else.

-- ---------------------------------------------------------------------------
-- 1. Column, constrained to a small JSON object
-- ---------------------------------------------------------------------------

alter table public.device_tokens
  add column if not exists notification_sounds jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'device_tokens_notification_sounds_object'
      and conrelid = 'public.device_tokens'::regclass
  ) then
    alter table public.device_tokens
      add constraint device_tokens_notification_sounds_object
      check (
        jsonb_typeof(notification_sounds) = 'object'
        and octet_length(notification_sounds::text) <= 512
      );
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Setting the choices for the caller's own device
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_device_notification_sounds'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.set_device_notification_sounds(
  p_fcm_token text,
  p_sounds jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  caller uuid := auth.uid();
  entry record;
begin
  if caller is null then
    raise exception 'not authenticated';
  end if;

  if p_fcm_token is null or length(trim(p_fcm_token)) = 0 then
    raise exception 'fcm token required';
  end if;

  if p_sounds is null or jsonb_typeof(p_sounds) <> 'object' then
    raise exception 'sounds must be an object';
  end if;

  -- Strict: an unknown category or sound is refused, never stored or coerced.
  for entry in select key, value from jsonb_each(p_sounds) loop
    if entry.key not in ('message', 'call', 'friend_request', 'feed') then
      raise exception 'unknown notification category';
    end if;
    if jsonb_typeof(entry.value) <> 'string'
       or (entry.value #>> '{}') not in ('whisper_chime', 'ring_burst', 'send_snap', 'silent') then
      raise exception 'unknown notification sound';
    end if;
  end loop;

  -- Matches on the caller's own row only. Zero rows (token not registered to
  -- this account) returns false, and the client reports that instead of
  -- treating it as saved.
  update public.device_tokens
     set notification_sounds = p_sounds,
         updated_at = now()
   where fcm_token = trim(p_fcm_token)
     and user_id = caller;

  return found;
end;
$$;

revoke execute on function public.set_device_notification_sounds(text, jsonb) from public;
revoke execute on function public.set_device_notification_sounds(text, jsonb) from anon;
grant execute on function public.set_device_notification_sounds(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Registration: a token that changes hands starts at the default channels
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'register_device_token_v2'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.register_device_token_v2(
  p_fcm_token text,
  p_platform text,
  p_client_kind text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  caller uuid := auth.uid();
  normalized_platform text;
  normalized_client_kind text;
begin
  if caller is null then
    raise exception 'not authenticated';
  end if;

  if p_fcm_token is null or length(trim(p_fcm_token)) = 0 then
    raise exception 'fcm token required';
  end if;

  if p_client_kind not in ('expo', 'capacitor') then
    raise exception 'invalid client kind';
  end if;

  normalized_platform := case
    when p_platform in ('android', 'ios', 'web') then p_platform
    else 'android'
  end;
  normalized_client_kind := p_client_kind;

  insert into public.device_tokens (user_id, fcm_token, platform, client_kind, message_preview)
  values (caller, trim(p_fcm_token), normalized_platform, normalized_client_kind, 'full')
  on conflict (fcm_token) do update
    set message_preview = case
          when public.device_tokens.user_id = caller then public.device_tokens.message_preview
          else 'full'
        end,
        notification_sounds = case
          when public.device_tokens.user_id = caller then public.device_tokens.notification_sounds
          else '{}'::jsonb
        end,
        user_id = caller,
        platform = excluded.platform,
        client_kind = excluded.client_kind,
        updated_at = now();
end;
$$;

revoke execute on function public.register_device_token_v2(text, text, text) from public;
revoke execute on function public.register_device_token_v2(text, text, text) from anon;
grant execute on function public.register_device_token_v2(text, text, text) to authenticated;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'register_device_token'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.register_device_token(
  p_fcm_token text,
  p_platform text default 'android'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'not authenticated';
  end if;

  if p_fcm_token is null or length(trim(p_fcm_token)) = 0 then
    raise exception 'fcm token required';
  end if;

  insert into public.device_tokens (user_id, fcm_token, platform, message_preview)
  values (
    caller,
    trim(p_fcm_token),
    case when p_platform in ('android', 'ios', 'web') then p_platform else 'android' end,
    'full'
  )
  on conflict (fcm_token) do update
    set message_preview = case
          when public.device_tokens.user_id = caller then public.device_tokens.message_preview
          else 'full'
        end,
        notification_sounds = case
          when public.device_tokens.user_id = caller then public.device_tokens.notification_sounds
          else '{}'::jsonb
        end,
        user_id    = caller,
        platform   = excluded.platform,
        updated_at = now();
end;
$$;

revoke execute on function public.register_device_token(text, text) from public;
revoke execute on function public.register_device_token(text, text) from anon;
grant execute on function public.register_device_token(text, text) to authenticated;
