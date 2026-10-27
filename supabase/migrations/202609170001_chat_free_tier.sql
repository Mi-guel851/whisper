-- ============================================================================
-- 202609170001_chat_free_tier.sql
--
-- CHAT FREE TIER
--
-- Product decision: ordinary text messages between people who may already
-- talk (friends, or the sender of a still-pending request) are FREE, up to
-- 500 characters per message. The existing per-conversation coin unlock
-- (chat_unlocks, 40 coins) stops being a paywall for basic chat and becomes
-- the "unlimited lengthy messages" upgrade: once a conversation is unlocked,
-- message length is unbounded and media/voice sending is permitted.
--
-- Server-side enforcement lives in the INSERT policy below, so a patched
-- client cannot send long free messages: the free arm additionally requires
-- the row to carry no media (media_url IS NULL) and a content length between
-- 1 and 500 characters.
--
-- Nothing here touches messaging rate limits (there are none by design),
-- voice calls (free), or the verification system.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. The free-tier relationship predicate.
--
-- Same relationship / block / ban arms as can_send_direct_message, minus the
-- chat_unlocks requirement. Kept as its own function so the strict predicate
-- (used by notification triggers and future writers) is unchanged.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'can_send_free_message'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.can_send_free_message(target_conversation_id uuid, target_sender_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.conversations c
    where c.id = target_conversation_id
      and target_sender_id in (c.user_a, c.user_b)
      and not exists (
        select 1
        from public.blocked_users b
        where (b.user_id = c.user_a and b.blocked_user_id = c.user_b)
           or (b.user_id = c.user_b and b.blocked_user_id = c.user_a)
      )
      and not public.user_is_banned(target_sender_id)
      -- Relationship arm, identical to can_send_direct_message: accepted
      -- friendship in either row direction, OR the sender of a still-pending
      -- request (the receiver of a pending request matches neither).
      and exists (
        select 1
        from public.friends f
        where (
            (f.user_id = target_sender_id and f.friend_id = (case when c.user_a = target_sender_id then c.user_b else c.user_a end))
         or (f.user_id = (case when c.user_a = target_sender_id then c.user_b else c.user_a end) and f.friend_id = target_sender_id)
        )
        union
        select 1
        from public.friend_requests r
        where r.status = 'pending'
          and r.sender_id = target_sender_id
          and r.receiver_id = (case when c.user_a = target_sender_id then c.user_b else c.user_a end)
      )
  );
$$;

revoke all on function public.can_send_free_message(uuid, uuid) from public, anon;
grant execute on function public.can_send_free_message(uuid, uuid) to authenticated, service_role;

comment on function public.can_send_free_message(uuid, uuid) is
  'Relationship/block/ban arms of the send gate WITHOUT the coin unlock: the predicate behind free (<=500 char, text-only) messages.';

-- ---------------------------------------------------------------------------
-- 2. The insert policy: unlocked senders keep full rights; everyone else may
--    send short text-only messages while the relationship arm allows it.
-- ---------------------------------------------------------------------------

drop policy if exists "Conversation members can send unlocked direct messages" on public.direct_messages;
drop policy if exists "Conversation members can send direct messages" on public.direct_messages;

create policy "Conversation members can send direct messages"
  on public.direct_messages
  for insert
  with check (
    auth.uid() = sender_id
    and (
      -- Unlocked: the historical gate, unchanged in meaning.
      public.can_send_direct_message(conversation_id, sender_id)
      or
      -- Free tier: text-only, 1..500 characters, relationship arm satisfied.
      (
        public.can_send_free_message(conversation_id, sender_id)
        and media_url is null
        and char_length(coalesce(content, '')) between 1 and 500
      )
    )
  );

comment on table public.direct_messages is
  'Free tier: text messages up to 500 characters are free; the per-conversation coin unlock removes the length cap and enables media/voice.';

commit;
