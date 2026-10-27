-- =============================================================================
-- 202610220001_repair_native_rpc_surface.sql
--
-- THE REPORT (2026-10-22, native app console)
--
--   [dms] preview RPC unavailable, windowing: Could not find the function
--   public.inbox_message_previews(p_conversation_ids) in the schema cache
--   [feed] impression batch failed: [Error: impressions were not recorded]
--
-- "IN THE SCHEMA CACHE" IS THE DIAGNOSIS. `inbox_message_previews` has been
-- defined since 202609100004 — a project answering PGRST202 for it either
-- never applied that migration, or applied it without PostgREST reloading
-- its schema cache afterwards (the SQL editor path does not always notify).
-- The clients already do the right thing in that world: the inbox falls
-- back to a windowed read, the feed falls back from `/api/feed/view` to
-- the recorder RPC. What was missing is a single file that repairs the
-- whole surface those fallbacks depend on, so applying THIS file alone —
-- once, in the SQL editor — restores the fast paths everywhere:
--
--   inbox    inbox_conversations()          (202609110001)
--            inbox_message_previews(uuid[]) (202609100004)
--            unread_message_counts(uuid[])  (202609070001)
--   feed     record_public_feed_impressions(uuid[]) with the
--            ON CONFLICT DO NOTHING guard (202610200004), both view
--            ledgers and both counter triggers (202610200004/5)
--
-- and then asks PostgREST to reload its schema cache, which is the step
-- whose absence produced the warning in the first place.
--
-- Nothing here changes a definition. Every body is copied verbatim from
-- the migration that owns it; every statement is `if not exists`,
-- `create or replace`, or guarded, so the file is safe to re-run and safe
-- on a project that is already healthy.
-- =============================================================================


-- ---------------------------------------------------------------------------
-- 1. INBOX — the conversation list, exact activity first.
--    (Verbatim from 202609110001.)
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'inbox_conversations'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.inbox_conversations()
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
  where c.user_a = auth.uid() or c.user_b = auth.uid()
  order by coalesce(latest.created_at, c.last_message_at) desc nulls last, c.id
  limit 300;
$$;

revoke all on function public.inbox_conversations() from public, anon;
grant execute on function public.inbox_conversations() to authenticated;


-- ---------------------------------------------------------------------------
-- 2. INBOX — exact previews, one row per conversation.
--    (Verbatim from 202609100004, index included.)
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'inbox_message_previews'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.inbox_message_previews(p_conversation_ids uuid[])
returns setof public.direct_messages
language sql
stable
security definer
set search_path = public
as $$
  select distinct on (m.conversation_id) m.*
  from public.direct_messages m
  where m.conversation_id = any (coalesce(p_conversation_ids, '{}'))
    and exists (
      select 1 from public.conversations c
      where c.id = m.conversation_id
        and (c.user_a = auth.uid() or c.user_b = auth.uid())
    )
  order by m.conversation_id, m.created_at desc, m.id desc;
$$;

revoke all on function public.inbox_message_previews(uuid[]) from public, anon;
grant execute on function public.inbox_message_previews(uuid[]) to authenticated;

create index if not exists direct_messages_conversation_time_idx
  on public.direct_messages (conversation_id, created_at desc);


-- ---------------------------------------------------------------------------
-- 3. INBOX — server-side unread counts.
--    (Verbatim from 202609070001.)
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'unread_message_counts'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.unread_message_counts(conversation_ids uuid[])
returns table (conversation_id uuid, unread bigint)
language sql
stable
security definer
set search_path = public
as $$
  select m.conversation_id, count(*)::bigint
  from public.direct_messages m
  where m.conversation_id = any (coalesce(conversation_ids, '{}'))
    and m.sender_id <> auth.uid()
    and m.read_at is null
    and exists (
      select 1 from public.conversations c
      where c.id = m.conversation_id
        and (c.user_a = auth.uid() or c.user_b = auth.uid())
    )
  group by m.conversation_id
$$;

revoke all on function public.unread_message_counts(uuid[]) from public;
grant execute on function public.unread_message_counts(uuid[]) to authenticated;


-- ---------------------------------------------------------------------------
-- 4. FEED — the view ledgers, the recorder, the counters.
--    (Verbatim from 202610200004 §1–3 and 202610200005 §1–2.)
-- ---------------------------------------------------------------------------

create table if not exists public.public_feed_post_views (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, viewer_id)
);

create index if not exists public_feed_post_views_post_idx
  on public.public_feed_post_views (post_id);

alter table public.public_feed_posts
  add column if not exists view_count integer not null default 0;

alter table public.public_feed_post_views enable row level security;

drop policy if exists "Users can view own feed impressions" on public.public_feed_post_views;
create policy "Users can view own feed impressions" on public.public_feed_post_views
  for select using (auth.uid() = viewer_id);

create table if not exists public.public_feed_post_guest_views (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  visitor_key text not null,
  created_at timestamptz not null default now(),
  primary key (post_id, visitor_key)
);

create index if not exists public_feed_post_guest_views_post_idx
  on public.public_feed_post_guest_views (post_id);

alter table public.public_feed_post_guest_views enable row level security;

drop function if exists public.record_public_feed_impressions(uuid[]);

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'record_public_feed_impressions'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.record_public_feed_impressions(post_ids uuid[])
returns table (post_id uuid, view_count integer)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  batch uuid[];
begin
  if v_uid is null then return; end if;
  if post_ids is null or array_length(post_ids, 1) is null then return; end if;

  select array_agg(distinct id) into batch from unnest(post_ids) as id;
  if batch is null then return; end if;
  batch := batch[1:200];

  insert into public.public_feed_post_views (post_id, viewer_id)
  select p.id, v_uid
  from public.public_feed_posts p
  where p.id = any(batch)
    and p.expires_at > now()
    and p.author_id <> v_uid
  on conflict (post_id, viewer_id) do nothing;

  return query
  select p.id, p.view_count
  from public.public_feed_posts p
  where p.id = any(batch);
end;
$$;

revoke all on function public.record_public_feed_impressions(uuid[]) from public;
revoke all on function public.record_public_feed_impressions(uuid[]) from anon;
grant execute on function public.record_public_feed_impressions(uuid[]) to authenticated;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'sync_public_feed_view_count'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.sync_public_feed_view_count()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.public_feed_posts
    set view_count = view_count + 1
    where id = new.post_id;
    return new;
  end if;

  update public.public_feed_posts
  set view_count = greatest(0, view_count - 1)
  where id = old.post_id;
  return old;
end;
$$;

drop trigger if exists public_feed_view_count_trigger on public.public_feed_post_views;
create trigger public_feed_view_count_trigger
after insert or delete on public.public_feed_post_views
for each row execute function public.sync_public_feed_view_count();

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'sync_public_feed_guest_view_count'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.sync_public_feed_guest_view_count()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.public_feed_posts
    set view_count = view_count + 1
    where id = new.post_id;
    return new;
  end if;

  update public.public_feed_posts
  set view_count = greatest(0, view_count - 1)
  where id = old.post_id;
  return old;
end;
$$;

drop trigger if exists public_feed_guest_view_count_trigger
  on public.public_feed_post_guest_views;
create trigger public_feed_guest_view_count_trigger
after insert or delete on public.public_feed_post_guest_views
for each row execute function public.sync_public_feed_guest_view_count();

/* Re-derive only upward, as 202610200004 §4 does: a ledger that is empty
   because recording was broken is not evidence that nobody viewed. */
update public.public_feed_posts p
set view_count = v.total
from (
  select post_id, count(*)::integer as total
  from public.public_feed_post_views
  group by post_id
) v
where v.post_id = p.id
  and p.view_count < v.total;


-- ---------------------------------------------------------------------------
-- 5. Reload the schema cache — the step whose absence caused the report.
--    Harmless where the cache is already current.
-- ---------------------------------------------------------------------------

notify pgrst, 'reload schema';
