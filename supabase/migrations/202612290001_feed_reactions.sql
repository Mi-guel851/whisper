-- ============================================================================
-- 202612290001_feed_reactions.sql
--
-- FIVE REACTIONS INSTEAD OF ONE PRIVATE HEART
--
-- Before this migration the only way to answer a public whisper was a binary
-- `public_feed_likes` row. On a feed whose content is confessions, vents and
-- jokes, "this made me cry" and "this made me laugh" were encoded identically,
-- and the author learned nothing but a number. Facebook solved this with
-- reactions; X never did. Whisper takes the Facebook shape and keeps the
-- Whisper guarantee.
--
-- ANONYMITY CONTRACT (do not weaken it later)
--
--   1. The reaction lives on the SAME row as the like: keyed (post_id,
--      user_id), one per person per post. No new table, no history, no
--      per-user time series.
--   2. What is exposed is AGGREGATE ONLY. `public_feed_reaction_summary`
--      returns counts grouped by kind. No function in this file returns a
--      reacting user id, and none ever should: a reaction must not become a
--      way to learn who reads a whisper.
--   3. `is_anonymous` posts are unaffected. A reaction confers no affinity:
--      it is not written to `feed_interaction_events` by this migration, so a
--      reaction can never be part of correlating anonymous whispers with a
--      profile.
--   4. Backwards compatible. `reaction` defaults to 'like', so a client built
--      before this migration keeps inserting valid rows (a plain like), and an
--      old reader that selects `post_id, user_id` keeps working unchanged.
--
-- The cached counters (`like_count_cached`) keep counting ROWS, so the heart
-- number remains "how many people reacted", whatever kind they chose.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. The column, its vocabulary, and the index the tally reads
-- ---------------------------------------------------------------------------

alter table public.public_feed_likes
  add column if not exists reaction text not null default 'like';

-- Case-insensitive in the constraint, stored lowercased by the trigger below,
-- so 'LIKE' from a hand-written client cannot create a second bucket while a
-- hostile value ('angry') is rejected at insert rather than rendering as a
-- heart.
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.public_feed_likes'::regclass
       and conname = 'public_feed_likes_reaction_check'
  ) then
    alter table public.public_feed_likes
      add constraint public_feed_likes_reaction_check
      check (reaction in ('like', 'funny', 'wow', 'sad', 'fire'));
  end if;
end $$;

create or replace function public.whisper_normalise_feed_reaction()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.reaction := lower(btrim(new.reaction));
  return new;
end;
$$;

drop trigger if exists trg_normalise_feed_reaction on public.public_feed_likes;
create trigger trg_normalise_feed_reaction
  before insert or update of reaction on public.public_feed_likes
  for each row execute function public.whisper_normalise_feed_reaction();

create index if not exists public_feed_likes_post_reaction_idx
  on public.public_feed_likes (post_id, reaction);

comment on column public.public_feed_likes.reaction is
  'One of like/funny/wow/sad/fire. Aggregated into public counts only; never exposed as "who reacted".';

-- ---------------------------------------------------------------------------
-- 2. The public tally
-- ---------------------------------------------------------------------------

-- One call per visible page rather than one per post. `security definer` so an
-- anonymous reader can still see the social proof the feed renders to everyone;
-- the function reads no column that identifies a person and returns none.
create or replace function public.public_feed_reaction_summary(p_post_ids uuid[])
returns table (post_id uuid, reaction text, count integer)
language sql
stable
security definer
set search_path = ''
as $$
  select l.post_id, l.reaction, count(*)::integer
    from public.public_feed_likes l
   where l.post_id = any(coalesce(p_post_ids, '{}'::uuid[]))
   group by l.post_id, l.reaction;
$$;

revoke all on function public.public_feed_reaction_summary(uuid[]) from public;
grant execute on function public.public_feed_reaction_summary(uuid[]) to anon, authenticated, service_role;

comment on function public.public_feed_reaction_summary(uuid[]) is
  'Aggregate reaction counts per post. Returns no user identifiers by design; do not add any.';

-- ---------------------------------------------------------------------------
-- 3. Realtime, so the strip moves when someone else reacts
-- ---------------------------------------------------------------------------

-- INSERT/DELETE were already published for this table; an UPDATE is what a
-- changed reaction emits, and without it a reader who switches 🔥→❤️ would
-- leave other open clients showing the old bucket until reload.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.public_feed_likes;
    exception when duplicate_object then null;
    end;
  end if;
end $$;

commit;
