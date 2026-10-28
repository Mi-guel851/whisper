-- ===========================================================================
-- CANONICAL PUSH SECRET NAMES + URL SHAPE GUARD (bypass the poisoned row)
--
-- THE POISONED ROW
--   On 2026-10-27/28 production kept dialing an unresolvable host even after
--   the legacy webhook triggers were dropped (202610280001): one failing
--   pg_net row per whisper, from public.post_to_edge_function itself. The
--   stored vault secret named 'edge_base_url' holds a bad value, and it has
--   survived every repair attempt because hosted Vault blocks all of them:
--     create_secret  -> 23505 duplicate key (the name already exists)
--     update table   -> 42501 permission denied for table secrets
--     update_secret  -> needs the row's id, and every id probe died in the
--                       same batch as an earlier error, so it never landed
--   A settings value that cannot be replaced is a settings value that must
--   be bypassed.
--
-- THE BYPASS
--   delivery_setting now reads names in preference order:
--     1. 'push_' || key   (canonical, created fresh — no history, no poison)
--     2. key             (legacy name, still honoured for existing setups)
--     3. the app.settings.* GUC (self-hosted fallback)
--   Creating 'push_edge_base_url' / 'push_service_role_key' can never hit
--   23505 (the names are new by definition), needs no id, and touches no
--   table. Old rows stay where they are, ignored, encrypted, harmless.
--
-- THE SHAPE GUARD
--   A bad value must never again masquerade as a DNS fault. Before enqueueing,
--   post_to_edge_function matches the computed URL against the only shape this
--   pipeline can dial and otherwise raises a warning that QUOTES the exact
--   stored string, so the next occurrence self-reports its poison into the
--   Postgres logs instead of looking like platform breakage.
--
-- Re-runnable. Trigger wiring, payloads and the feed path are untouched.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- 1. delivery_setting: canonical name first, legacy second, GUC last
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'delivery_setting'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;

create or replace function public.delivery_setting(setting_key text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v text;
begin
  select d.decrypted_secret into v
    from vault.decrypted_secrets d
   where d.name in ('push_' || setting_key, setting_key)
   order by (d.name = 'push_' || setting_key) desc, d.created_at desc
   limit 1;
  if v is not null and v <> '' then
    return v;
  end if;
  return nullif(current_setting('app.settings.' || setting_key, true), '');
exception when others then
  return nullif(current_setting('app.settings.' || setting_key, true), '');
end;
$$;

revoke execute on function public.delivery_setting(text) from public;
revoke execute on function public.delivery_setting(text) from anon;
revoke execute on function public.delivery_setting(text) from authenticated;


-- ---------------------------------------------------------------------------
-- 2. post_to_edge_function: quote the poison instead of swallowing it
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'post_to_edge_function'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;

create or replace function public.post_to_edge_function(fn text, payload jsonb)
returns void language plpgsql security definer set search_path = public, net as $$
declare
  service_key text := public.delivery_setting('service_role_key');
  target_url text := public.edge_function_url(fn);
begin
  if service_key is null or service_key = '' or target_url is null then
    raise warning
      'push skipped: create the vault secrets push_edge_base_url and push_service_role_key (see docs/push-delivery-runbook.md)';
    return;
  end if;

  /* The only shape pg_net can dial for this pipeline. Anything else means the
     stored base value is poison (placeholder, quotes, newline, wrong ref) —
     say so with the value in the message instead of queueing a request whose
     failure reads like a platform outage. */
  if target_url !~ '^https://[a-z0-9-]+\.supabase\.co/functions/v1/[a-z-]+$' then
    raise warning
      'push skipped: edge_base_url holds an unusable value: [%]', target_url;
    return;
  end if;

  perform net.http_post(
    url := target_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || service_key
    ),
    body := payload,
    timeout_milliseconds := 5000
  );
exception when others then
  raise warning 'push via % failed: %', fn, sqlerrm;
end;
$$;

revoke execute on function public.post_to_edge_function(text, jsonb) from public;
revoke execute on function public.post_to_edge_function(text, jsonb) from anon;
revoke execute on function public.post_to_edge_function(text, jsonb) from authenticated;
