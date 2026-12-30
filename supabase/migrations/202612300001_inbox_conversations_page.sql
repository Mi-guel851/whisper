-- ---------------------------------------------------------------------------
-- Inbox pagination: a true keyset-cursor page over exact activity.
--
-- `inbox_conversations()` (202609110001) ranks by the true latest message
-- but takes no arguments and caps at 300 rows, so a client cannot page
-- past row 300 through it and must either enumerate the table (up to the
-- client's 1,800-row ceiling) or slice a window out of the 300. This
-- function is the same exact-activity read with a (activity, id) keyset
-- cursor: pass the last row of the previous page as
-- (p_after_at, p_after_id) and receive the next p_limit rows, newest
-- first. Ties break on id DESC to match the client's local index and the
-- table fallback (the legacy function broke ties on id ASC, which only
-- permuted same-instant rows).
--
-- Until this migration is applied by hand, the native client falls back to
-- slicing the legacy 300-row answer for page one and keyset-paging the
-- conversations table on (last_message_at, id) after that — see
-- whisper-native/lib/dms.ts `networkFetchConversationsPage`.
--
-- The two partial indexes serve the table-keyset fallback and this
-- function's participant filter at 100k-user scale: without them every
-- page is a scan of conversations filtered by user_a/user_b. They are
-- created CONCURRENTLY-unsafe inside a migration transaction on purpose
-- (the repo's migrations run in one transaction); if the table is large
-- in production, create them concurrently by hand first — IF NOT EXISTS
-- makes this file a no-op for them afterwards.
-- ---------------------------------------------------------------------------

create index if not exists conversations_user_a_activity_idx
  on public.conversations (user_a, last_message_at desc nulls last, id desc);
create index if not exists conversations_user_b_activity_idx
  on public.conversations (user_b, last_message_at desc nulls last, id desc);

create or replace function public.inbox_conversations_page(
  p_limit integer default 80,
  p_after_at timestamptz default null,
  p_after_id uuid default null
)
returns table (
  id uuid,
  user_a uuid,
  user_b uuid,
  user_a_last_read_at timestamptz,
  user_b_last_read_at timestamptz,
  last_message_at timestamptz,
  last_message_sender_id uuid,
  latest_message_at timestamptz,
  latest_message_sender_id uuid
)
language sql
stable
security definer
set search_path = public
as $$
  select
    c.id,
    c.user_a,
    c.user_b,
    c.user_a_last_read_at,
    c.user_b_last_read_at,
    c.last_message_at,
    c.last_message_sender_id,
    latest.created_at as latest_message_at,
    latest.sender_id as latest_message_sender_id
  from public.conversations as c
  left join lateral (
    select dm.created_at, dm.sender_id
    from public.direct_messages as dm
    where dm.conversation_id = c.id
    order by dm.created_at desc, dm.id desc
    limit 1
  ) as latest on true
  where (c.user_a = auth.uid() or c.user_b = auth.uid())
    and (
      p_after_id is null
      or (coalesce(latest.created_at, c.last_message_at, '-infinity'::timestamptz), c.id)
         < (coalesce(p_after_at, '-infinity'::timestamptz), p_after_id)
    )
  order by coalesce(latest.created_at, c.last_message_at) desc nulls last, c.id desc
  limit greatest(1, least(coalesce(p_limit, 80), 300));
$$;

revoke all on function public.inbox_conversations_page(integer, timestamptz, uuid) from public, anon;
grant execute on function public.inbox_conversations_page(integer, timestamptz, uuid) to authenticated;
