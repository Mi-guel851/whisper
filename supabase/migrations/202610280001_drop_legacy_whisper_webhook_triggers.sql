-- ===========================================================================
-- DROP THE LEGACY WHISPER WEBHOOK TRIGGERS (the last dashboard-owned link)
--
-- WHAT THESE TRIGGERS ARE
--   Supabase "Database Webhooks" created from the dashboard: AFTER INSERT
--   triggers on a table whose function is supabase_functions.http_request,
--   with the target URL baked into the trigger arguments — typed into a form,
--   invisible to this repo, and never validated by anything.
--
-- WHY THEY MUST GO
--   1. notify-new-whisper was RETIRED to a no-op stub in 202609100003: it
--      verifies the service role, logs one line, and answers 200 without
--      sending anything. Whispers are delivered by deliver_notification_push
--      -> notify-on-notification (202609100007, reworked 202610180003). The
--      webhook therefore contributes nothing to delivery.
--   2. Worse than nothing: a hand-typed URL rots. On 2026-10-27 production
--      showed repeated pg_net rows failing with "Couldn't resolve host name"
--      at whisper time while the example.com control resolved fine — a dial
--      at a host that no longer exists, queued forever after every whisper,
--      masking the health of the real path in net._http_response.
--   3. The dashboard page that owns them has moved/hidden across dashboard
--      versions ("not there"), so an operator cannot even inspect the URL.
--      Anything an operator cannot see must not be part of the pipeline.
--
-- WHAT THIS DOES
--   Drops every non-internal trigger on public.messages whose function is
--   supabase_functions.http_request, by catalog scan — no form, no page, no
--   URL knowledge required. Re-runnable: with none present it drops nothing.
--   Delivery is unaffected: the repo-owned triggers
--   (whisper_notification_record_trigger -> notify_new_whisper_record ->
--   deliver_notification_push_trigger -> notify-on-notification) carry
--   whispers end to end, with the URL read from Vault by
--   public.delivery_setting (202610270004).
-- ===========================================================================

do $$
declare
  t record;
  dropped text[] := '{}';
begin
  for t in
    select tg.tgname
      from pg_trigger tg
      join pg_proc      p on p.oid = tg.tgfoid
      join pg_namespace n on n.oid = p.pronamespace
     where not tg.tgisinternal
       and tg.tgrelid = 'public.messages'::regclass
       and n.nspname = 'supabase_functions'
       and p.proname = 'http_request'
  loop
    execute format('drop trigger %I on public.messages', t.tgname);
    dropped := dropped || t.tgname;
  end loop;
  if cardinality(dropped) = 0 then
    raise notice 'no legacy http_request webhook triggers on public.messages';
  else
    raise notice 'dropped legacy whisper webhook triggers: %', dropped;
  end if;
end $$;
