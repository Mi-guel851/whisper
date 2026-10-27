-- Missed calls get their own push route: the calls channel, the caller's face,
-- and Call back / Mark as read instead of Reply / Mark as read / Mute.
--
-- WHY THIS IS A TRIGGER AND NOT ANOTHER REWRITE
--
-- A missed-call alert is written in three different places:
--
--   1. `public.notify_missed_call()` (202609090005) — the trigger for the
--      transition into `missed = true` on a ringing call log;
--   2. `public.end_call_log()` (202609120003) — a ringing call that ends
--      without an answer;
--   3. `public.expire_stale_calls()` (202609120004) — the server-side sweep for
--      a callee whose device never came back.
--
-- All three insert a `type = 'message'` row whose `source_id` is the call log,
-- and all three describe the same event. Re-declaring three functions of
-- several hundred lines each — one of them the call-lifecycle RPC — to change
-- one JSON key would be three chances to drop a line of unrelated behaviour.
--
-- Instead this migration adds ONE `before insert` trigger that recognises a
-- missed-call row from data the database already holds: `source_id` names a
-- `call_logs` row that is missed and belongs to the same user as the alert. The
-- recognition is exact, not a text match: nothing else in the schema writes a
-- notification whose `source_id` is a missed call log of its own recipient.
--
-- WHAT IT CHANGES
--
--   metadata.type  -> 'missed_call'   (the push route; see
--                                      supabase/functions/_shared/pushPayload.ts)
--   metadata.call_id -> call_logs.call_id  (the Call back button's identity, the
--                                            same id the ring/cancel packets use)
--   metadata.route -> '/chat/<conversation_id>' when absent, so a tap opens the
--                     conversation (where the call lives) instead of the generic
--                     notifications list
--
-- The ROW's `type` stays 'message'. That is deliberate: the web client's inbox,
-- its unread badge and its grouping all key on `type`, and this migration does
-- not rewrite a screen it was not asked to touch. The push route is a separate,
-- narrower decision, made per alert, and `metadata.type` is where the push
-- layer already reads it from (`routeFor` in notify-on-notification).
--
-- Re-runnable: the trigger is dropped and recreated, and no column is altered.

-- ---------------------------------------------------------------------------
-- 1. Tag a missed-call alert at insert time
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'tag_missed_call_notification'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.tag_missed_call_notification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_call record;
begin
  /* Only a message-type alert can be a missed call: the ringing-call alert is
     type 'call' and is deliberately left alone. */
  if new.type <> 'message' or new.source_id is null then
    return new;
  end if;

  /* The alert must be ABOUT this user: the call log's callee is the row's
     recipient. That pairing is the recognition — not the title, not the body. */
  select c.call_id, c.conversation_id, c.missed
    into v_call
    from public.call_logs c
   where c.id = new.source_id
     and c.callee_id = new.user_id
   limit 1;

  if not found or not coalesce(v_call.missed, false) then
    return new;
  end if;

  /* Merge, never replace: the insert sites already wrote conversation_id and
     route, and this only has to add what the push layer needs. */
  new.metadata := coalesce(new.metadata, '{}'::jsonb)
    || jsonb_build_object('type', 'missed_call', 'call_id', v_call.call_id::text);

  if v_call.conversation_id is not null then
    new.metadata := new.metadata
      || jsonb_build_object(
           'conversation_id', v_call.conversation_id,
           'conversationId', v_call.conversation_id
         );

    /* Only when the row did not already say where its tap goes: two of the three
       insert sites write a route, the oldest one does not. */
    if new.metadata ->> 'route' is null then
      new.metadata := new.metadata
        || jsonb_build_object('route', '/chat/' || v_call.conversation_id::text);
    end if;
  end if;

  return new;
end;
$$;

do $$
begin
  if to_regclass('public.call_logs') is null then
    raise warning 'Missed-call push route skipped: public.call_logs does not exist in this environment.';
    return;
  end if;

  drop trigger if exists notifications_tag_missed_call on public.notifications;

  create trigger notifications_tag_missed_call
    before insert on public.notifications
    for each row execute function public.tag_missed_call_notification();

  raise notice 'missed-call alerts are now tagged with metadata.type = missed_call';
end $$;

-- ---------------------------------------------------------------------------
-- 2. The edge function that is expected to exist alongside this migration
-- ---------------------------------------------------------------------------
-- `notify-on-notification` reads `metadata.type`, so a missed call now arrives
-- as route `missed_call`: the calls channel, the caller's stored-or-generated
-- handle as the title, "Missed call" as the body, the caller's face as the
-- large icon, and the `whisper-missed-call` button set. The message preview
-- setting still governs the caller's name: a device set to Hidden learns only
-- that a call was missed.
--
-- No deploy step is required for this migration beyond deploying the function
-- from the same commit as the rest of the push changes.
