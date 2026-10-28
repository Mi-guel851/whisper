-- ===========================================================================
-- ACCEPT THE ALTERNATE EDGE-FUNCTION HOST (platform DNS workaround)
--
-- EVIDENCE (2026-10-28, same-second probe pair in net._http_response):
--   net.http_get('https://example.com')                        -> 200
--   net.http_get('https://<ref>.supabase.co/functions/v1/...') -> Couldn't
--                                                                 resolve
--                                                                 host name
-- pg_net inside this hosted project resolves the public internet but not the
-- project's own public hostname — a split-horizon DNS fault on the platform
-- side. Every setting was clean by then; the dial itself was undeliverable.
--
-- Supabase edge functions are also served on the global edge network at
--   https://<ref>.functions.supabase.co/<function>
-- (no /functions/v1 prefix). If pg_net can resolve THAT host, delivery moves
-- there with a one-line vault change and no code change. The 202610280002
-- shape guard, written when only one hostname was conceivable, would reject
-- the alternate form — so this widens it to accept exactly two shapes:
--   https://<ref>.supabase.co/functions/v1/<fn>
--   https://<ref>.functions.supabase.co/<fn>
-- and keeps rejecting everything else, quotes-included.
--
-- Re-runnable. Only the guard regex changes; payloads, triggers, reader
-- preference order and retry behaviour are untouched.
-- ===========================================================================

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

  /* Two dialable shapes: the classic project host and the global edge
     network host. Anything else means the stored base value is poison
     (placeholder, quotes, newline, wrong ref) — say so with the value in the
     message instead of queueing a request whose failure reads like a
     platform outage. */
  if target_url !~ '^https://[a-z0-9-]+(\.supabase\.co/functions/v1|\.functions\.supabase\.co)/[a-z-]+$' then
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
