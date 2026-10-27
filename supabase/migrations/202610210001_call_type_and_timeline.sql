-- ============================================================================
-- 202610210001_call_type_and_timeline.sql
--
-- CALL CARDS: the two facts the timeline could not state honestly.
--
-- 1. THE KIND OF CALL.
--
--    `call_logs` recorded that a call happened but never whether the camera
--    was ever on. The web client can turn video on mid-call
--    (`toggleVideo`), and the timeline rendered every one of those as "Voice
--    call" — a card that contradicts what the two people did. Worse, there was
--    no way to add the fact later without guessing: the row is the record.
--
--    `call_type` is that fact, with a default that keeps every pre-existing
--    row and every audio call exactly as it is. It is written by
--    `set_call_video`, which only a participant of a still-live call may
--    call, and only ever moves `audio -> video` (a call where the camera was
--    on for a moment is a video call; turning it off again does not un-happen
--    it, which is also how WhatsApp labels the entry).
--
-- 2. THE TIMELINE INDEX.
--
--    Every conversation screen loads "this conversation's calls, newest
--    first" on open and again on each realtime row. The existing
--    `call_logs_conversation_idx (conversation_id, started_at desc)` serves
--    that; the added `id` column makes the ordering total, so two calls that
--    started in the same millisecond have one stable position in both clients
--    instead of an arbitrary one that can flip between a refetch and a
--    realtime insert.
--
-- WHAT IS DELIBERATELY NOT HERE
--
--   * No new client write path. `call_logs` stays read-only to clients; the
--     only writers remain `start_call_log`, `end_call_log`, the expiry sweep
--     and this one narrow setter. A client cannot fabricate a duration, an
--     outcome, or a connected call, because it has no UPDATE grant at all.
--   * No change to `start_call_log` or `end_call_log`. Their signatures are
--     called by both apps with named arguments; adding a parameter would
--     create an overload and silently change which body runs (the exact bug
--     202609120003 fixed). The default column is enough.
--
-- Re-runnable. Nothing here drops data.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. The call kind
-- ---------------------------------------------------------------------------

alter table public.call_logs add column if not exists call_type text;

update public.call_logs set call_type = 'audio' where call_type is null;

alter table public.call_logs alter column call_type set default 'audio';
alter table public.call_logs alter column call_type set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'call_logs_call_type_check'
      and conrelid = 'public.call_logs'::regclass
  ) then
    alter table public.call_logs add constraint call_logs_call_type_check
      check (call_type in ('audio', 'video'));
  end if;
exception when others then
  raise warning 'call_logs.call_type check skipped: %', sqlerrm;
end $$;

-- The total order: conversation, newest first, ties broken by id.
create index if not exists call_logs_timeline_idx
  on public.call_logs (conversation_id, started_at desc, id);

-- ---------------------------------------------------------------------------
-- 2. Marking a live call as a video call
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_call_video'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.set_call_video(p_call_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_log public.call_logs;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if p_call_id is null then
    raise exception 'call_id is required' using errcode = '22023';
  end if;

  /* FOR UPDATE: the camera can be enabled on the same call from two devices
     in the same second, and the update must be a single write either way. */
  select * into v_log
    from public.call_logs
   where call_id = p_call_id
     and (caller_id = v_me or callee_id = v_me)
   for update;

  if not found then
    -- Not this participant's call, or no such call. The same answer for both:
    -- a caller cannot use this to discover that a call id exists.
    raise exception 'Call not found' using errcode = 'P0002';
  end if;

  /* Only a call that is still going. A finished call's record is history; a
     late packet from a hung client must not rewrite what happened. */
  if v_log.status not in ('ringing', 'answered') then
    return jsonb_build_object(
      'call_id', v_log.call_id, 'call_type', v_log.call_type, 'ignored', true
    );
  end if;

  if v_log.call_type = 'video' then
    return jsonb_build_object(
      'call_id', v_log.call_id, 'call_type', 'video', 'ignored', true
    );
  end if;

  update public.call_logs set call_type = 'video' where id = v_log.id;

  return jsonb_build_object(
    'call_id', v_log.call_id, 'call_type', 'video', 'changed', true
  );
end;
$$;

revoke all on function public.set_call_video(uuid) from public, anon;
grant execute on function public.set_call_video(uuid) to authenticated;

commit;
