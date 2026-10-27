-- =============================================================================
-- Feed analytics — make impressions land, and make reposts/quote refs storable
-- =============================================================================
--
-- WHY THIS EXISTS (2026-10-20)
--
-- 1. Impressions were being thrown away by a unique violation.
--
--    `public_feed_post_views` is a permanent ledger with
--    `primary key (post_id, viewer_id)`: you view a post once, one row exists,
--    forever. `202608030001` inserted with `on conflict ... do nothing`, which
--    is what makes a repeat view a no-op.
--
--    `202609020001` and `202609070001` both re-created
--    `record_public_feed_impressions(uuid[])` and both dropped that conflict
--    guard, replacing it with a "2 second" `not exists` window. That window is
--    the wrong shape for the constraint: after two seconds the same viewer
--    passes the guard and the insert hits the primary key. Postgres aborts the
--    whole statement, the RPC errors, and the client — which batches views —
--    loses every post in that batch, not just the repeat. So the longer you used
--    the feed, the fewer views were recorded, and the per-post analytics of
--    posts people had already seen stopped moving at all. That is "analytics
--    isn't recording", on web and native alike: both clients call this RPC and
--    both discard the batch on error.
--
--    The fix is to restore the conflict guard, dedupe the incoming batch, and
--    keep the author exclusion that `202609070001` also dropped (authors were
--    counting their own views).
--
-- 2. The trigger that maintains `view_count` is re-asserted, because a views
--    row that nobody folds into the counter is the same bug wearing a
--    different hat.
--
-- 3. Reposts and quote references are re-asserted (idempotently) so a
--    deployment that never ran `202609170003` stops silently degrading. Both
--    clients probe those objects and fall back to a device-local mirror when
--    they are missing — which reads as "repost didn't repost" and "quote didn't
--    quote" to the person who tapped, because nothing reached the server.
--
-- Nothing here drops or renames an existing object, and every statement is
-- re-runnable.
-- =============================================================================


-- ---------------------------------------------------------------------------
-- 1. The ledger this all rests on
--
-- Re-asserted rather than assumed. `public_feed_post_views` and
-- `public_feed_posts.view_count` arrive in 202608030001, and a deployment that
-- skipped it would get a function that creates cleanly and then fails on every
-- call — plpgsql does not validate a body at creation, so a migration that only
-- replaced the function would look applied while views still never recorded.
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

/* You may read your own view rows and nobody else's; the aggregate is the
   counter on the post, so the feed can show a total without leaking who read
   what. Writes go through this migration's function or the API route, both of
   which run as the definer/service role — there is deliberately no INSERT
   policy. */
drop policy if exists "Users can view own feed impressions" on public.public_feed_post_views;
create policy "Users can view own feed impressions" on public.public_feed_post_views
  for select using (auth.uid() = viewer_id);


-- ---------------------------------------------------------------------------
-- 2. The impression recorder, with the guard it must never lose again
-- ---------------------------------------------------------------------------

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
/* The OUT parameters are named `post_id` and `view_count` because that is the
   row shape both clients read. Inside this body those names also match columns,
   and without this directive `on conflict (post_id, viewer_id)` is ambiguous —
   PL/pgSQL raises rather than guessing. That is very likely why the guard was
   dropped when the function started returning a table instead of void; the
   directive keeps the shape and the guard. */
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  batch uuid[];
begin
  if v_uid is null then return; end if;
  if post_ids is null or array_length(post_ids, 1) is null then return; end if;

  /* Dedupe first: a retried flush and a page that renders one post twice both
     send the same id more than once, and each copy would otherwise be a
     separate insert attempt. The 200 cap is the PostgREST amplification guard
     from 202609070001, kept. */
  select array_agg(distinct id) into batch from unnest(post_ids) as id;
  if batch is null then return; end if;
  batch := batch[1:200];

  insert into public.public_feed_post_views (post_id, viewer_id)
  select p.id, v_uid
  from public.public_feed_posts p
  where p.id = any(batch)
    and p.expires_at > now()
    /* An author never counts toward their own post. */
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


-- ---------------------------------------------------------------------------
-- 3. The counter trigger
-- ---------------------------------------------------------------------------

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

-- Re-derive the counters from the ledger once, so a database that ran the
-- broken function for a while does not keep its undercount forever.
update public.public_feed_posts p
set view_count = coalesce(v.total, 0)
from (
  select post_id, count(*)::integer as total
  from public.public_feed_post_views
  group by post_id
) v
where v.post_id = p.id
  and p.view_count <> coalesce(v.total, 0);

/* Posts with no ledger rows but a non-zero counter (rows deleted with the
   viewer's profile, or the counter bumped before the trigger existed) go back
   to zero only when the ledger is empty for them. */
update public.public_feed_posts p
set view_count = 0
where p.view_count <> 0
  and not exists (
    select 1 from public.public_feed_post_views v where v.post_id = p.id
  );


-- ---------------------------------------------------------------------------
-- 4. Live analytics: the panel listens for new view rows
-- ---------------------------------------------------------------------------

do $$
begin
  alter publication supabase_realtime add table public.public_feed_post_views;
exception when duplicate_object then null;
end $$;


-- ---------------------------------------------------------------------------
-- 5. Reposts + quotes, re-asserted
--
-- Identical in intent to 202609170003. Present so a deployment that skipped it
-- has the objects the clients probe; the clients stop falling back to the
-- device the moment these exist.
-- ---------------------------------------------------------------------------

create table if not exists public.public_feed_reposts (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create index if not exists public_feed_reposts_post_idx
  on public.public_feed_reposts (post_id, created_at desc);

create index if not exists public_feed_reposts_user_idx
  on public.public_feed_reposts (user_id, created_at desc);

alter table public.public_feed_reposts enable row level security;

drop policy if exists "Anyone can view feed reposts" on public.public_feed_reposts;
create policy "Anyone can view feed reposts" on public.public_feed_reposts
  for select using (true);

drop policy if exists "Users can repost feed posts" on public.public_feed_reposts;
create policy "Users can repost feed posts" on public.public_feed_reposts
  for insert with check (auth.uid() = user_id);

drop policy if exists "Users can remove own feed reposts" on public.public_feed_reposts;
create policy "Users can remove own feed reposts" on public.public_feed_reposts
  for delete using (auth.uid() = user_id);

/* The write path is a direct table insert from the client (no RPC), so the
   grants have to exist for the policy to be reached at all. */
grant select, insert, delete on public.public_feed_reposts to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.public_feed_reposts;
exception when duplicate_object then null;
end $$;

alter table public.public_feed_posts
  add column if not exists quote_post_id uuid
    references public.public_feed_posts(id) on delete set null;

create index if not exists public_feed_posts_quote_idx
  on public.public_feed_posts (quote_post_id)
  where quote_post_id is not null;

do $$
begin
  alter table public.public_feed_posts
    add constraint public_feed_posts_quote_not_self
    check (quote_post_id is null or quote_post_id <> id);
exception when duplicate_object then null;
end $$;
