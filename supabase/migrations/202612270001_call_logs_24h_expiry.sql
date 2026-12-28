-- 2026-12-27 — Call history disappears with the chat it belongs to.
--
-- THE BUG THIS FIXES
--
-- 202612240001_dm_24h_expiry.sql put 1:1 chats on a 24-hour clock: messages,
-- photos and voice notes are hidden by a restrictive RLS policy and then
-- physically deleted. `call_logs` was missed. Both clients interleave
-- call_logs with direct_messages in the timeline (a call card sits between the
-- messages it interrupted — see app/chat/[conversationId]/page.tsx and
-- whisper-native/app/conversation.tsx), so the user saw a chat empty itself of
-- messages while the call list survived forever. WhatsApp treats "Missed voice
-- call" rows as part of the disappearing conversation, and so must we.
--
-- WHAT CHANGES
--
--   1. A RESTRICTIVE select policy on `call_logs`, loaded with the same
--      predicate as `direct_messages`: a call is visible while it is younger
--      than 24 hours OR its conversation is not on the clock (either
--      participant opted out). Restrictive policies AND with the existing
--      "Participants can view call logs" policy, so membership is still
--      required and nothing has to be re-derived here.
--   2. The existing sweep (`sweep_expired_direct_messages_core`) also deletes
--      aged call rows for conversations on the clock. The function's signature
--      and grants do not change, so pg_cron, /api/chat/sweep and both clients'
--      lazy `sweep_my_expired_direct_messages()` calls keep working untouched
--      and start collecting calls too. Its return value is now "rows removed"
--      (messages + call cards), which is what every caller reports.
--   3. A helper for the clients' local caches, mirroring
--      `chat_expiry_conversation_ids()`: the same set of conversations, with
--      the note that call cards on them expire too.
--
-- Ordering note: `call_logs.started_at` is the call's own clock, and it is
-- what the timeline sorts by, so it is what expiry measures — not `created_at`
-- (identical for every row in practice, but `started_at` is the truth the UI
-- shows).

begin;

-- ---------------------------------------------------------------------------
-- 1. Restrictive visibility policy — the same window as the messages
-- ---------------------------------------------------------------------------

drop policy if exists "Call logs expire after 24 hours" on public.call_logs;
create policy "Call logs expire after 24 hours"
  on public.call_logs as restrictive for select to authenticated
  using (
    started_at > clock_timestamp() - interval '24 hours'
    or not public.conversation_auto_delete_24h(conversation_id)
  );

-- No new index: `call_logs_conversation_idx (conversation_id, started_at desc)`
-- from 202609090004 already serves both the policy's predicate and the sweep's
-- DELETE. A partial index here would need `now()` in its predicate, and a
-- predicate must be immutable — Postgres rejects it, which is exactly the kind
-- of migration that fails on a fresh project and nowhere else.

-- ---------------------------------------------------------------------------
-- 2. The sweep also deletes expired call history
--
-- Redefined verbatim from 202612240001 with one addition: a call-log DELETE
-- for the same conversations and the same predicate. `conversation_auto_delete_24h`
-- is evaluated per row through the conversations join, exactly as the message
-- candidates do, so an opted-out conversation keeps BOTH its messages and its
-- calls.
-- ---------------------------------------------------------------------------

create or replace function public.sweep_expired_direct_messages_core(
  p_limit integer default 200,
  p_owner uuid default null
)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 1000);
  v_doomed uuid[];
  v_storage text[];
  v_deleted integer := 0;
  v_calls integer := 0;
begin
  select coalesce(array_agg(id), '{}'::uuid[]) into v_doomed
    from (
      select d.id
        from public.direct_messages d
        join public.conversations c on c.id = d.conversation_id
        join public.profiles pa on pa.id = c.user_a
        join public.profiles pb on pb.id = c.user_b
       where d.created_at <= clock_timestamp() - interval '24 hours'
         and coalesce(pa.chat_auto_delete_24h, true) = true
         and coalesce(pb.chat_auto_delete_24h, true) = true
         and (p_owner is null or p_owner in (c.user_a, c.user_b))
       order by d.created_at
       limit v_limit
    ) candidates;

  -- Calls go first: they reference nothing, and doing them even when no
  -- message is due is what makes an otherwise quiet chat (calls only) expire.
  delete from public.call_logs cl
   using public.conversations c, public.profiles pa, public.profiles pb
   where c.id = cl.conversation_id
     and pa.id = c.user_a
     and pb.id = c.user_b
     and cl.started_at <= clock_timestamp() - interval '24 hours'
     and coalesce(pa.chat_auto_delete_24h, true) = true
     and coalesce(pb.chat_auto_delete_24h, true) = true
     and (p_owner is null or p_owner in (c.user_a, c.user_b));
  get diagnostics v_calls = row_count;

  if coalesce(array_length(v_doomed, 1), 0) = 0 then
    return v_calls;
  end if;

  -- Queue per-message Cloudinary photos in the same transaction as the delete.
  -- The existing drainer (/api/cloudinary/sweep) holds the destroy secret.
  -- Shared GIF/sticker URLs live in `media_url`, never `image_path`, so they
  -- are deliberately not touched.
  if to_regclass('public.cloudinary_deletion_queue') is not null then
    insert into public.cloudinary_deletion_queue (url)
    select distinct d.image_path
      from public.direct_messages d
     where d.id = any(v_doomed)
       and d.image_path like 'https://res.cloudinary.com/%'
    on conflict (url) do nothing;
  end if;

  -- Voice notes and legacy view-once photos stored in Supabase Storage.
  if to_regclass('storage.objects') is not null then
    select coalesce(array_agg(distinct name), '{}'::text[]) into v_storage
      from (
        select d.audio_path as name
          from public.direct_messages d
         where d.id = any(v_doomed) and d.audio_path is not null
        union
        select d.image_path as name
          from public.direct_messages d
         where d.id = any(v_doomed)
           and d.image_path is not null
           and d.image_path not like 'https://res.cloudinary.com/%'
      ) assets;

    if coalesce(array_length(v_storage, 1), 0) > 0 then
      delete from storage.objects
       where bucket_id in ('voice-messages', 'view-once-photos')
         and name = any(v_storage);
    end if;
  end if;

  -- Row delete fires `whisper_broadcast_direct_message` (DELETE) for both
  -- participants, and cascades pinned_messages and message_reactions.
  delete from public.direct_messages where id = any(v_doomed);
  get diagnostics v_deleted = row_count;

  -- Alerts about a deleted message must not linger in the notification tray.
  if to_regclass('public.notifications') is not null then
    delete from public.notifications
     where type = 'message' and source_id = any(v_doomed);
  end if;

  return v_deleted + v_calls;
end $$;

-- ---------------------------------------------------------------------------
-- 3. The clock, as the clients' local caches need to read it
--
-- `chat_expiry_conversation_ids()` (202612240001) already answers "which of my
-- conversations expire"; the native cache uses it to purge SQLite history. The
-- same list also governs cached call cards, so it is re-stated here with that
-- contract spelled out rather than duplicated under a second name.
-- ---------------------------------------------------------------------------

comment on function public.chat_expiry_conversation_ids() is
  'Conversations of the caller where BOTH participants have chat_auto_delete_24h on. Everything on this clock — messages, photos, voice notes and call_logs — disappears 24 hours after it was sent. Clients purge their local caches for exactly these conversations.';

notify pgrst, 'reload schema';
commit;
