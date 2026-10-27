-- The registration functions were putting new device rows on Full previews.
--
-- WHAT HAPPENED
--
-- 202610100001 established the rule for a device that has never chosen:
-- `message_preview` defaults to 'sender', a token that changes owner resets to
-- 'sender', and anything missing, stale or unknown resolves to 'sender'. Full is
-- always something a person asked for. The whole point of the column is that a
-- push cannot carry message text to a device that never opted in — including
-- the Capacitor shell, which has no preview setting and never writes one.
--
-- 202610110001 re-declared both registration functions (to add the sound reset)
-- with `'full'` in the four places that matter: the value inserted for a new
-- row, and the value written when a token changes owner. The header of that
-- migration says it redefined them "with the body they had in 202610100001 plus
-- the owner reset, and nothing else" — the default was changed by accident, in
-- a migration about sound. The effect: every new registration, and every
-- account switch, silently opted that token into Full previews.
--
-- WHY 'sender' AND NOT 'full'
--
-- The app has its own product default (DEFAULT_PREVIEW_MODE, Full) and pushes it
-- to its own token row through set_device_message_preview as soon as it can. So
-- the row default only decides what happens before a device has ever spoken, and
-- for clients that never speak at all. That case has exactly one safe answer:
-- show the sender, not the words. A device that wants Full asks for it.
--
-- THIS MIGRATION
--
-- Re-creates both functions with the bodies from 202610110001 and the four
-- defaults corrected to 'sender'. Nothing else changes: same signature, same
-- owner reset for the sound choices, same grants. Rows that already exist are
-- left alone — an existing 'full' may be a real choice, and a device that never
-- chose re-syncs its own preference the next time it registers.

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
    'sender'
  )
  on conflict (fcm_token) do update
    set message_preview = case
          when public.device_tokens.user_id = caller then public.device_tokens.message_preview
          else 'sender'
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

-- The column default is the last line of defence for a row written by something
-- other than these functions. It was already 'sender' (202610100001); restated
-- here so the rule survives a re-run of any earlier file.
alter table public.device_tokens
  alter column message_preview set default 'sender';
