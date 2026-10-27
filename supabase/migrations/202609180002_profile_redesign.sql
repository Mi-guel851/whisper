-- =============================================================================
-- Profile redesign support: follows, user reports, profile post browsing
-- =============================================================================
--
-- The redesigned profile pages (app/profile, app/u/[username]) read three
-- things that did not exist as first-class objects before:
--
--   1. follows — who follows whom. The stats row (Followers / Following) and
--      the follow toggle on another user's profile all read and write this
--      table. It is deliberately a tiny public graph: follower lists are
--      visible on profile pages, so rows are world-readable, but only the
--      follower can create or delete their own row.
--
--   2. user_reports — `public_feed_reports` is keyed to a post, which cannot
--      carry a "report this person" action from a profile page. This table
--      mirrors its reason check so both queues sort the same way.
--
--   3. profile_posts_for() — the content grid needs to know which of a
--      user's posts carry a photo, but `image_path` is deliberately absent
--      from every client select (see lib/feedApi.ts: the bytes only move
--      through /api/feed/photo, where the view-once receipt and the block
--      check live). A definer RPC is the codebase's established answer to
--      "the browser needs the fact, never the key": it returns the same
--      column set the grid renders plus a `has_image` boolean, and nothing
--      that lets a client build a storage URL.
--
-- Everything here is idempotent so re-running against a database that
-- already grew these objects by hand is a no-op.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. follows
--
-- Composite key: following twice is the same fact as following once, so the
-- key makes an upsert an idempotent toggle and there is no way to stack
-- duplicate rows for one (follower, following) pair.
-- -----------------------------------------------------------------------------

create table if not exists public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  following_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint follows_no_self_follow check (follower_id <> following_id)
);

create index if not exists follows_following_idx
  on public.follows (following_id);

alter table public.follows enable row level security;

-- Follower counts are public profile stats, so the list is world-readable —
-- the same standing as the profiles table itself. Writes are self-only:
-- a user can only ever act as their own follower.
drop policy if exists "Anyone can view follows" on public.follows;
create policy "Anyone can view follows" on public.follows
  for select using (true);

drop policy if exists "Users can follow" on public.follows;
create policy "Users can follow" on public.follows
  for insert with check (auth.uid() = follower_id);

drop policy if exists "Users can unfollow" on public.follows;
create policy "Users can unfollow" on public.follows
  for delete using (auth.uid() = follower_id);


-- -----------------------------------------------------------------------------
-- 2. user_reports
--
-- Same closed reason set as public_feed_reports (one vocabulary for the whole
-- moderation queue), same 400-character detail cap, same one-report-per-
-- reporter-per-target invariant.
-- -----------------------------------------------------------------------------

create table if not exists public.user_reports (
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reported_user_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (reason in ('spam', 'harassment', 'sexual', 'violence', 'self_harm', 'other')),
  details text check (details is null or char_length(details) <= 400),
  created_at timestamptz not null default now(),
  primary key (reporter_id, reported_user_id),
  constraint user_reports_no_self_report check (reporter_id <> reported_user_id)
);

create index if not exists user_reports_reported_idx
  on public.user_reports (reported_user_id, created_at desc);

alter table public.user_reports enable row level security;

drop policy if exists "Users file own user reports" on public.user_reports;
create policy "Users file own user reports" on public.user_reports
  for insert with check (auth.uid() = reporter_id);


-- -----------------------------------------------------------------------------
-- 3. profile_posts_for()
--
-- One function serves all three browseable tabs of the profile grid:
--   'whispers' — root posts (no parent), the default tab
--   'replies'  — threaded replies
--   'media'    — posts carrying a photo
--
-- `stable` rather than `volatile`: the grid re-queries on tab switches, and a
-- stable function can be cached inside the statement without lying about
-- freshness (created_at ordering plus the 24h expiry window is the real
-- currency of this data).
--
-- Limits are clamped server-side: the client paginates in 24-row pages, but a
-- caller that sends 100000 should not be able to make this scan the whole
-- feed.
-- -----------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'profile_posts_for'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.profile_posts_for(
  p_author uuid,
  p_tab text default 'whispers',
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (
  id uuid,
  body text,
  created_at timestamptz,
  view_count integer,
  parent_post_id uuid,
  has_image boolean
)
language sql
security definer
set search_path = public
stable
as $$
  select
    p.id,
    p.body,
    p.created_at,
    coalesce(p.view_count, 0) as view_count,
    p.parent_post_id,
    (p.image_path is not null) as has_image
  from public.public_feed_posts p
  where p.author_id = p_author
    and p.expires_at > now()
    and case
          when p_tab = 'replies' then p.parent_post_id is not null
          when p_tab = 'media'   then p.image_path is not null
          else p.parent_post_id is null
        end
  order by p.created_at desc
  limit greatest(1, least(48, coalesce(p_limit, 24)))
  offset greatest(0, coalesce(p_offset, 0));
$$;

revoke execute on function public.profile_posts_for(uuid, text, integer, integer) from public;
grant execute on function public.profile_posts_for(uuid, text, integer, integer) to anon, authenticated;
