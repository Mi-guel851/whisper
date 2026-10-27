-- ===========================================================================
-- PUSH DELIVERY SETTINGS MOVE TO VAULT (the GUC path was never executable)
--
-- 202608190003 built the push enqueue on two custom GUCs:
--
--   alter database postgres set app.settings.edge_base_url = '...';
--   alter database postgres set app.settings.service_role_key = '...';
--
-- On hosted Supabase that statement can NEVER run: the `postgres` role is not
-- a superuser (select usesuper from pg_user where usename = current_user),
-- and setting a custom parameter at database level requires one, so it dies
-- with
--
--   ERROR: 42501: permission denied to set parameter "app.settings.edge_base_url"
--
-- The instruction was unexecutable from the day it shipped, which made
-- `post_to_edge_function` a silent no-op on production: every push took the
-- "push skipped" warning branch and nothing was ever enqueued. (Same class of
-- bug Supabase's own database-webhook docs warn about; their documented
-- storage for webhook URLs/tokens is Vault.)
--
-- THE FIX: settings are read from `vault.decrypted_secrets` by name
-- ('edge_base_url', 'service_role_key'), created out-of-repo with
--
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1',
--                              'edge_base_url', 'push delivery base url');
--   select vault.create_secret('<service_role key>',
--                              'service_role_key', 'push delivery bearer key');
--
-- which the `postgres` role IS allowed to run, and which keeps the bearer key
-- encrypted at rest instead of in pg_db_role_setting in the clear. The GUCs
-- remain as a fallback for self-hosted stacks where postgres is superuser, so
-- local `supabase start` setups keep working untouched. Missing Vault (a bare
-- local postgres) degrades to the GUC fallback, never to an error: the lookup
-- is exception-wrapped because a settings read must never roll back the
-- message that triggered the push.
--
-- Re-runnable. Trigger wiring and payloads are untouched.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- 1. One reader for both settings: vault first, GUC fallback
-- ---------------------------------------------------------------------------

-- Stale-signature guard (repo house rule): CREATE OR REPLACE cannot change a
-- return type (42P13), and deployments can hold variants from partial applies.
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
  /* vault is schema-qualified on purpose: naming it in search_path would make
     CREATE FUNCTION fail on stacks without the vault schema, while a runtime
     miss lands in the exception branch below. */
  select d.decrypted_secret into v
    from vault.decrypted_secrets d
   where d.name = setting_key
   order by d.created_at desc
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
-- 2. edge_function_url reads through the reader
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'edge_function_url'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;

create or replace function public.edge_function_url(fn text)
returns text language sql stable security definer set search_path = public as $$
  select rtrim(nullif(public.delivery_setting('edge_base_url'), ''), '/')
         || '/' || fn;
$$;

revoke execute on function public.edge_function_url(text) from public;
revoke execute on function public.edge_function_url(text) from anon;
revoke execute on function public.edge_function_url(text) from authenticated;


-- ---------------------------------------------------------------------------
-- 3. post_to_edge_function reads both settings through the reader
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
      'push skipped: create the vault secrets edge_base_url and service_role_key (see docs/push-delivery-runbook.md)';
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
