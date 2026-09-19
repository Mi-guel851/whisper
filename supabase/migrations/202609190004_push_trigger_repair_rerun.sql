-- ===========================================================================
-- Re-run of the legacy pg_net push-trigger repair (202608230002).
--
-- WHY THIS FILE EXISTS
--
-- On 2026-09-19 a phone screenshot of the live app showed the anonymous-whisper
-- send failing with the exact symptom 202608230002 was written for:
--
--     function net.http_post(text, jsonb, jsonb, integer) does not exist
--
-- That error is a legacy trigger function calling pg_net POSITIONALLY with
-- (url, body, headers, timeout) — the integer landing where `headers jsonb`
-- is expected — and, because the trigger runs inside the sender's transaction,
-- the exception rolls the whisper insert back. One broken trigger on
-- `public.notifications` (or `public.messages`) therefore breaks anonymous
-- whispers, chat messages and friend requests at once.
--
-- The repair is a scan-and-drop sweep plus a re-attach of the safe trigger,
-- and it is idempotent, so re-running it on a project where the original never
-- landed — or where a legacy trigger was re-created by hand afterwards — costs
-- nothing and restores every write path. That is all this migration does; it
-- invents no new behaviour.
--
-- WHAT IT DOES
--   1. Drops every non-internal trigger whose function body calls
--      `net.http_post` directly (the tell for a legacy push trigger). Nothing
--      in this repository matches: our triggers reach pg_net only through
--      `public.post_to_edge_function`, which is not a trigger and swallows
--      every failure into a warning.
--   2. Re-attaches `notification_push_trigger` on `public.notifications` when
--      `deliver_notification_push()` exists, so delivery keeps working after
--      the sweep.
--   3. Proves the safe wrapper cannot raise, by aiming it at a function name
--      that cannot exist. If that self-test ever propagates an exception the
--      migration says so loudly instead of letting a push take a message down.
--
-- Re-runnable. On a clean database it drops nothing and says so.
-- ===========================================================================

do $$
declare
  victim record;
  dropped integer := 0;
begin
  for victim in
    select
      tg.tgname                          as trigger_name,
      ns.nspname                         as table_schema,
      cl.relname                         as table_name,
      pns.nspname || '.' || p.proname    as function_name
    from pg_trigger tg
    join pg_class     cl  on cl.oid = tg.tgrelid
    join pg_namespace ns  on ns.oid = cl.relnamespace
    join pg_proc      p   on p.oid = tg.tgfoid
    join pg_namespace pns on pns.oid = p.pronamespace
    where not tg.tgisinternal
      -- The direct pg_net call is the tell. Everything this repo installs
      -- reaches pg_net through public.post_to_edge_function instead, so a
      -- trigger function containing this string is by definition legacy.
      and p.prosrc ilike '%net.http_post%'
      -- Never touch the safe wrapper, however it ends up referenced.
      and p.proname <> 'post_to_edge_function'
      -- System schemas are not ours to rewrite.
      and ns.nspname not in ('pg_catalog', 'information_schema')
  loop
    execute format(
      'drop trigger if exists %I on %I.%I',
      victim.trigger_name, victim.table_schema, victim.table_name
    );

    dropped := dropped + 1;

    raise notice
      'dropped legacy push trigger "%" on %.% (called %) — writes to that table will now succeed',
      victim.trigger_name, victim.table_schema, victim.table_name, victim.function_name;
  end loop;

  if dropped = 0 then
    raise notice
      'no legacy pg_net triggers found; if writes still fail with a net.http_post error, run the diagnostic query in 202608230002''s header';
  else
    raise notice
      'removed % legacy push trigger(s); delivery runs through deliver_notification_push (202608190003).',
      dropped;
  end if;
end $$;


-- ---------------------------------------------------------------------------
-- Make sure the correct path is actually attached.
-- ---------------------------------------------------------------------------

do $$
begin
  if to_regprocedure('public.deliver_notification_push()') is null then
    raise notice
      'deliver_notification_push() is missing — apply 202608190003_notification_delivery.sql, then re-run this file';
    return;
  end if;

  drop trigger if exists notification_push_trigger on public.notifications;

  create trigger notification_push_trigger
    after insert on public.notifications
    for each row execute function public.deliver_notification_push();

  raise notice 'notification_push_trigger reattached to public.notifications';
end $$;


-- ---------------------------------------------------------------------------
-- Belt and braces: prove the safe wrapper cannot raise.
-- ---------------------------------------------------------------------------

do $$
begin
  if to_regprocedure('public.post_to_edge_function(text, jsonb)') is null then
    raise notice 'post_to_edge_function is missing — apply 202608190003 first';
    return;
  end if;

  perform public.post_to_edge_function(
    'whisper-selftest-nonexistent-function',
    jsonb_build_object('selftest', true)
  );

  raise notice 'push wrapper degrades safely: a delivery failure cannot roll back a write';
exception when others then
  raise warning
    'post_to_edge_function still raises (%) — pushes may still be able to break writes', sqlerrm;
end $$;
