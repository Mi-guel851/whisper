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
--   2. Nothing here exposes WHO reacted, and nothing exposes the KIND of anyone
--      else's reaction either. The feed shows the count of reactions (the like
--      count it always showed) and the reader's own emoji; a public tally of
--      kinds was built, then removed at product direction — the constant-time
--      way to keep that true is to have no aggregate reader at all.
--   3. `is_anonymous` posts are unaffected. A reaction confers no affinity:
--      it is not written to `feed_interaction_events` by this migration, so a
--      reaction can never be part of correlating anonymous whispers with a
--      profile.
--   4. Backwards compatible. `reaction` defaults to 'like', so a client built
--      before this migration keeps inserting valid rows (a plain like), and an
--      old reader that selects `post_id, user_id` keeps working unchanged.
--
-- The cached counters (`like_count_cached`) keep counting ROWS, so the number
-- beside the reaction remains "how many people reacted", whatever kind they
-- chose. Kinds are therefore never published — only stored.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. The column, its vocabulary, and the index a tally would read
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
-- 2. What this migration deliberately does NOT create
-- ---------------------------------------------------------------------------

-- No `public_feed_reaction_summary(uuid[])`. It existed in the first cut of
-- this feature to draw a Facebook-style "❤️ 12 😂 4" strip under a whisper and
-- was removed with the strip: with no aggregate reader in the product, the
-- staging database is the only place a tally of kinds can live. Re-adding one
-- means re-arguing anonymity (it must return counts and no user ids) and
-- re-testing it.

commit;
