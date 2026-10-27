-- Per-device message preview, enforced on the server before a push is built.
--
-- WHY THIS EXISTS
--
-- Direct-message pushes used to carry up to 120 characters of the message
-- text on every device, whatever that device's lock-screen setting said. A
-- phone set to "Hidden" still received the words in the FCM payload, which
-- the device cannot un-send. The sender now reads this column for each token
-- and builds the payload from it:
--
--   full    title = sender handle, body = message text
--   sender  title = sender handle, body = "New message"          (DEFAULT)
--   hidden  title = "Whisper",     body = "New message", no face
--
-- A missing, unknown or stale value is treated as 'sender'. It is never
-- treated as 'full'.
--
-- WHY IT IS ON THE TOKEN ROW
--
-- The preference has to exist while the app is closed, so the server needs it,
-- and it has to be per device: two phones on one account may legitimately
-- differ. The row is already per device (one FCM token = one row), already
-- owned by the account that registered it, and already removed on sign-out.
--
-- WHO MAY WRITE IT
--
-- Only the definer function below, and only for a token the caller already owns.
-- There is no insert/update policy for clients (see 202608230001), so a client
-- cannot change another account's device, nor name a token it does not own.
--
-- Everything here is additive and re-runnable. Existing Capacitor and Expo
-- clients keep working: they simply get the generic payload until they set a
-- mode.

-- ---------------------------------------------------------------------------
-- 1. Column, constrained to the three modes
-- ---------------------------------------------------------------------------

alter table public.device_tokens
  add column if not exists message_preview text not null default 'sender';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'device_tokens_message_preview_check'
      and conrelid = 'public.device_tokens'::regclass
  ) then
    alter table public.device_tokens
      add constraint device_tokens_message_preview_check
      check (message_preview in ('full', 'sender', 'hidden'));
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Setting the preview for the caller's own device
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_device_message_preview'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.set_device_message_preview(
  p_fcm_token text,
  p_mode text
)
returns boolean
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

  if p_mode is null or p_mode not in ('full', 'sender', 'hidden') then
    raise exception 'invalid preview mode';
  end if;

  if p_fcm_token is null or length(trim(p_fcm_token)) = 0 then
    raise exception 'fcm token required';
  end if;

  -- Matches on the caller's own row only. Zero rows (token not registered to
  -- this account, or already revoked) returns false, and the client keeps the
  -- stored mode to retry on its next registration.
  update public.device_tokens
     set message_preview = p_mode,
         updated_at = now()
   where fcm_token = trim(p_fcm_token)
     and user_id = caller;

  return found;
end;
$$;

revoke execute on function public.set_device_message_preview(text, text) from public;
revoke execute on function public.set_device_message_preview(text, text) from anon;
grant execute on function public.set_device_message_preview(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. A token that changes hands starts back at the safe default
-- ---------------------------------------------------------------------------
-- Without this, a phone that was on "full" under account A would keep sending
-- A's preference after account B signs in. The new owner must choose again.
-- The reset happens only when the owner actually changes. A plain re-register by
-- the same account keeps its chosen mode.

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
  values (caller, trim(p_fcm_token), normalized_platform, normalized_client_kind, 'sender')
  on conflict (fcm_token) do update
    set message_preview = case
          when public.device_tokens.user_id = caller then public.device_tokens.message_preview
          else 'sender'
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
    'sender'
  )
  on conflict (fcm_token) do update
    set message_preview = case
          when public.device_tokens.user_id = caller then public.device_tokens.message_preview
          else 'sender'
        end,
        user_id    = caller,
        platform   = excluded.platform,
        updated_at = now();
end;
$$;

revoke execute on function public.register_device_token(text, text) from public;
revoke execute on function public.register_device_token(text, text) from anon;
grant execute on function public.register_device_token(text, text) to authenticated;
