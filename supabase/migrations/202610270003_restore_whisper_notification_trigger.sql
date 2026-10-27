-- ===========================================================================
-- RESTORE THE WHISPER NOTIFICATION TRIGGER FUNCTION (repairs whisper sending)
--
-- DIAGNOSIS (2026-10-27, proven by a live rollback-safe probe insert):
--
--   begin;
--   set local role authenticated;
--   insert into public.messages (id, recipient_id, message) values (...);
--   rollback;
--
--   ERROR: 42703: record "new" has no field "sender_id"
--   CONTEXT: SQL expression "new.recipient_id = new.sender_id"
--   PL/pgSQL function notify_new_whisper_record() line 3 at IF
--
-- The fatal body came FROM THIS REPO: 202609100007_notification_targeting.sql
-- recreates the function with a self-send guard written against
-- `new.sender_id` — a column `messages` has never had in this repo's schema
-- (the sender columns are sender_user_id, sender_username, ...). The same
-- guard is correct in that migration's coin-transfer twin (coin_transfers
-- HAS both columns); copied onto messages it is fatal. PL/pgSQL resolves
-- NEW.<field> at EXECUTION time, so from the moment 202609100007 was applied
-- EVERY insert into messages aborted inside this AFTER trigger: web and
-- native, guest and signed-in, text and photo. The send route saw an
-- unmapped code and showed its generic failure toast — which is also why
-- `supabase db push` always reported "up to date": the live database matches
-- this repo exactly; the repo itself was wrong.
--
-- This is the second, independent blocker behind 202610270001: that
-- migration repaired the sender_* NOT NULL violation (23502); this one
-- repairs the trigger that killed the insert before nullability was even
-- reached. Triggers fire in name order and the probe proved the other four
-- messages triggers (ban, block-guard, discard, image-folder) all pass.
--
-- THE REPAIR is the canonical body, verbatim from 202608130001: insert one
-- notifications row per whisper, no reference to any sender column at all
-- (the discard trigger blanks client sender context in a BEFORE trigger, so
-- an AFTER trigger could not read a trustworthy sender value anyway — and
-- it does not need one: the notification belongs to the recipient).
-- Idempotent: CREATE OR REPLACE, trigger wiring untouched.
-- ===========================================================================

-- Stale-signature guard (repo house rule): CREATE OR REPLACE cannot change a
-- return type (42P13), and deployments can hold variants from partial applies.
-- Drop dependency-free stale variants first; the trigger-bound current one
-- survives until this replace rebinds it.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'notify_new_whisper_record'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;

create or replace function public.notify_new_whisper_record()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, type, title, body, source_id, metadata)
  values (
    new.recipient_id,
    'message',
    'New Anonymous Whisper 👻',
    coalesce(left(new.message, 120), 'Sent you a photo'),
    new.id,
    jsonb_build_object('message_id', new.id, 'type', 'whisper')
  );
  return new;
end;
$$;
