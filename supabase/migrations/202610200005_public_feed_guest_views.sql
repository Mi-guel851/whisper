-- =============================================================================
-- 202610200005_public_feed_guest_views.sql
--
-- PUBLIC FEED: VIEWABLE SIGNED OUT, COUNTED SIGNED OUT, WRITABLE ONLY SIGNED IN
--
-- THE REPORT (2026-10-20, third pass on this bug)
--
--   "impressions... are still staying 0 even after applying the SQL"
--   "users should be able to view a public feed post shared through link
--    normally, but if they want to like or comment, a pop-up should tell them
--    to sign up to continue"
--
-- WHY THE COUNT WAS STILL ZERO, AND WHY IT WAS NOT THE SQL
--
-- The ledger, the recorder and the counter trigger were all correct after
-- 202610200004. The problem is that NOTHING EVER WROTE TO THEM for the people
-- who actually read the public feed:
--
--   * `public_feed_post_views.viewer_id` is `not null references profiles(id)`,
--     so an anonymous reader is unrepresentable by construction. No row, no
--     count, forever — no matter how many migrations run.
--   * The web client returned `{failed: [], counts: []}` without a session and
--     never even sent the request, and the page refused to load the feed at all
--     without one (`if (!session) { setLoading(false); return }`). So the only
--     readings the counter could ever see were signed-in, non-author ones.
--
-- On a feed that is public by design — `Anyone can view active feed posts`
-- (20260731, tightened in 20260916) — that is the whole audience.
--
-- WHAT THIS MIGRATION ADDS
--
--   1. A GUEST LEDGER. `public_feed_post_guest_views (post_id, visitor_key)` —
--      one row per post per browser, `visitor_key` being an opaque random id in
--      an httpOnly cookie issued by the route. No FK to profiles, because a
--      guest is not a profile. The primary key is the deduplication, exactly as
--      `(post_id, viewer_id)` is on the signed-in ledger: a refresh does not
--      inflate the number, a new reader does.
--
--   2. A COUNTER TRIGGER for it. Both ledgers fold into the same
--      `public_feed_posts.view_count`, so the number the feed renders is one
--      number: unique readers, signed in plus signed out, never the author.
--
--   3. READ ACCESS for the `anon` role on the surfaces a shared link needs:
--      the feed reader function, the posts table (for the fallback read and for
--      the author-identity join), photos, and like counts. Viewing is public;
--      nothing here grants a write. RLS still decides which rows — this only
--      stops "permission denied for function" from turning a shared link into a
--      sign-in wall.
--
-- NOTHING HERE ALLOWS AN ANONYMOUS WRITE. Likes, replies, reposts and posts are
-- still `authenticated`-only at the database; the sign-up prompt the person sees
-- is the UI catching up with a rule the database already enforces.
--
-- Re-runnable: every statement is `if not exists`, `create or replace`, or
-- guarded by `to_regclass` / `to_regprocedure`.
-- =============================================================================


-- ---------------------------------------------------------------------------
-- 1. The guest ledger
-- ---------------------------------------------------------------------------

create table if not exists public.public_feed_post_guest_views (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  /* Opaque random id from the visitor cookie. Never a profile id, never an IP,
     never anything derived from the person — the only thing it has to do is be
     stable enough to deduplicate one browser's reads. */
  visitor_key text not null,
  created_at timestamptz not null default now(),
  primary key (post_id, visitor_key)
);

create index if not exists public_feed_post_guest_views_post_idx
  on public.public_feed_post_guest_views (post_id);

/* Writes come from the route's service role only. RLS on with no policy is the
   strongest statement of that: even a leaked anon key cannot insert a view. */
alter table public.public_feed_post_guest_views enable row level security;


-- ---------------------------------------------------------------------------
-- 2. One counter, both ledgers
-- ---------------------------------------------------------------------------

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


-- ---------------------------------------------------------------------------
-- 3. A shared link reads like it does for a signed-in reader
--
-- Without these, `public_feed_page` answers 42501 for an anonymous caller and
-- the client falls back to a plain table read — which then needs a table grant
-- of its own. Both are granted so either path works, and the client is able to
-- treat a permission error as "this deployment has not run me yet" rather than
-- as a broken feed.
-- ---------------------------------------------------------------------------

do $$
begin
  if to_regclass('public.public_feed_posts') is not null then
    execute 'grant select on public.public_feed_posts to anon';
  end if;

  if to_regclass('public.public_feed_post_photos') is not null then
    execute 'grant select on public.public_feed_post_photos to anon';
  end if;

  if to_regclass('public.public_feed_likes') is not null then
    execute 'grant select on public.public_feed_likes to anon';
  end if;

  if to_regclass('public.public_feed_reposts') is not null then
    execute 'grant select on public.public_feed_reposts to anon';
  end if;

  /* Column-level, never `grant select on profiles`: the public feed renders a
     handle, a display name and an avatar for non-anonymous authors, and those
     are the only three columns a signed-out reader has any business seeing. */
  if to_regclass('public.profiles') is not null then
    begin
      execute 'grant select (id, username, display_name, avatar_url) on public.profiles to anon';
    exception when undefined_column then
      raise notice 'profiles is missing one of the feed columns; skipped the anon column grant';
    end;
  end if;

  /* The read paths. Same functions a signed-in reader calls, so a shared link
     is ranked, expiry-checked and hidden-filtered identically. */
  if to_regprocedure('public.public_feed_page(text,text,text,integer,integer)') is not null then
    execute 'grant execute on function public.public_feed_page(text,text,text,integer,integer) to anon';
  end if;

  if to_regprocedure('public.public_feed_thread(uuid)') is not null then
    execute 'grant execute on function public.public_feed_thread(uuid) to anon';
  end if;

  if to_regprocedure('public.public_feed_spotlight()') is not null then
    execute 'grant execute on function public.public_feed_spotlight() to anon';
  end if;

  if to_regprocedure('public.public_feed_random(uuid[])') is not null then
    execute 'grant execute on function public.public_feed_random(uuid[]) to anon';
  end if;
end $$;


-- ---------------------------------------------------------------------------
-- 4. Re-derive the counters from BOTH ledgers
--
-- Monotonic, for the same reason 202610200004's backfill is: a counter can only
-- be raised to what the ledgers can prove. Lowering it would erase history on a
-- database whose recording was broken — which is exactly the database this is
-- being run on.
-- ---------------------------------------------------------------------------

update public.public_feed_posts p
set view_count = v.total
from (
  select post_id, sum(n)::integer as total
  from (
    select post_id, count(*) as n from public.public_feed_post_views group by post_id
    union all
    select post_id, count(*) as n from public.public_feed_post_guest_views group by post_id
  ) both_ledgers
  group by post_id
) v
where v.post_id = p.id
  and p.view_count < v.total;


-- ---------------------------------------------------------------------------
-- 5. Done. What a healthy project looks like afterwards:
--
--   select count(*) from public.public_feed_post_guest_views;
--       → grows as signed-out readers open the feed or a shared link,
--       one row per browser per post, never for the author.
--
--   select id, view_count from public.public_feed_posts order by created_at desc limit 5;
--       → the number the feed renders, now including those guests.
-- ---------------------------------------------------------------------------
