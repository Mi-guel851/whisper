-- Distinguish the Capacitor shell from Expo native installs which share the
-- same Android platform label. The Capacitor Android project owns a custom
-- FirebaseMessagingService that renders MessagingStyle and its DM actions;
-- Expo Notifications needs an ordinary FCM notification payload to display in
-- the background. Without this discriminator, data-only delivery breaks Expo.

alter table public.device_tokens
  add column if not exists client_kind text not null default 'expo';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'device_tokens_client_kind_check'
      and conrelid = 'public.device_tokens'::regclass
  ) then
    alter table public.device_tokens
      add constraint device_tokens_client_kind_check
      check (client_kind in ('expo', 'capacitor'));
  end if;
end
$$;

-- Keep the original register_device_token(text,text) RPC intact for older
-- builds. New clients use this version so the push sender can choose the
-- correct Android delivery mode without weakening token ownership or RLS.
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

  insert into public.device_tokens (user_id, fcm_token, platform, client_kind)
  values (caller, trim(p_fcm_token), normalized_platform, normalized_client_kind)
  on conflict (fcm_token) do update
    set user_id = caller,
        platform = excluded.platform,
        client_kind = excluded.client_kind,
        updated_at = now();
end;
$$;

revoke execute on function public.register_device_token_v2(text, text, text) from public;
revoke execute on function public.register_device_token_v2(text, text, text) from anon;
grant execute on function public.register_device_token_v2(text, text, text) to authenticated;
