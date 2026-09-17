-- ===========================================================================
-- Public Feed — reposts + quote posts (X parity)
--
-- Additive only. Nothing existing is dropped, renamed or redefined:
-- `public_feed_posts` keeps every column, and `public_feed_page` keeps its
-- exact signature — the client reads the new state through small side
-- queries (like the saved-posts pattern) so this migration can land at any
-- time and a client that has not been updated keeps working untouched.
--
-- What it adds
--   1. public_feed_reposts — one row per person per post, the same shape and
--      the same RLS story as public_feed_likes (anyone may count, only the
--      owner may write their own row).
--   2. public_feed_posts.quote_post_id — a root post may embed exactly one
--      other live post. Replies may not quote (a quote is a top-level post,
--      the same rule X enforces); the API route enforces that, and the column
--      accepts null so pre-migration clients simply never set it.
--
-- Why the counts are NOT denormalised into columns: the feed is a 24-hour
-- window, so the working set is small and a per-page aggregate is cheaper
-- than the correctness cost of another trigger that can drift. `view_count`
-- stays denormalised because it already is, with a trigger that already works.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- 1. Reposts
-- ---------------------------------------------------------------------------

create table if not exists public.public_feed_reposts (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  -- One repost per person per post. This is the double-tap protection, and it
  -- is a primary key rather than a frontend check, so two taps racing each
  -- other cannot both land.
  primary key (post_id, user_id)
);

create index if not exists public_feed_reposts_post_idx
  on public.public_feed_reposts (post_id, created_at desc);

create index if not exists public_feed_reposts_user_idx
  on public.public_feed_reposts (user_id, created_at desc);

alter table public.public_feed_reposts enable row level security;

-- Anyone may count — the total is public, exactly like the like total.
drop policy if exists "Anyone can view feed reposts" on public.public_feed_reposts;
create policy "Anyone can view feed reposts" on public.public_feed_reposts
  for select using (true);

-- Only your own row, in both directions.
drop policy if exists "Users can repost feed posts" on public.public_feed_reposts;
create policy "Users can repost feed posts" on public.public_feed_reposts
  for insert with check (auth.uid() = user_id);

drop policy if exists "Users can remove own feed reposts" on public.public_feed_reposts;
create policy "Users can remove own feed reposts" on public.public_feed_reposts
  for delete using (auth.uid() = user_id);

-- Live counts, the same subscription the likes already use.
do $$ begin
  alter publication supabase_realtime add table public.public_feed_reposts;
exception when duplicate_object then null; end $$;


-- ---------------------------------------------------------------------------
-- 2. Quote posts
-- ---------------------------------------------------------------------------

-- The embedded post. `on delete set null` rather than cascade: a quote is its
-- author's own post with its own comment, so it survives the quoted post's
-- expiry — the card then renders as "no longer available" instead of the
-- whole post vanishing with it.
alter table public.public_feed_posts
  add column if not exists quote_post_id uuid
    references public.public_feed_posts(id) on delete set null;

create index if not exists public_feed_posts_quote_idx
  on public.public_feed_posts (quote_post_id)
  where quote_post_id is not null;

-- A post cannot quote itself. The API route also refuses quotes on replies
-- and quotes of expired posts, which need liveness checks a constraint cannot
-- express cheaply.
do $$
begin
  alter table public.public_feed_posts
    add constraint public_feed_posts_quote_not_self
    check (quote_post_id is null or quote_post_id <> id);
exception when duplicate_object then null;
end $$;
