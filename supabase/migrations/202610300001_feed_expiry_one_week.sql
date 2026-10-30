-- Public feed posts expire ONE WEEK after they are written (was 24 hours).
--
-- The 24-hour rule was introduced by 202608080001_public_feed_24h_expiry.sql,
-- which is also where the shape of this change comes from: TWO places decide the
-- deadline, and changing only one of them silently does nothing.
--
--   1. the column default on `expires_at`, and
--   2. `set_public_feed_link()`, whose INSERT branch stamps the deadline itself
--      (`new.expires_at := coalesce(new.created_at, now()) + interval ...`).
--
-- Both move to 7 days here. The trigger remains the authority: it overwrites
-- whatever the client sent, so a client cannot extend a post's life by passing
-- its own `expires_at`, and it still only stamps on INSERT — `sync_public_feed_
-- view_count()` runs an UPDATE per impression, and stamping on UPDATE would let
-- a busy post push its own deadline forward every time it was read.
--
-- Nothing else needs to change: `cleanup_expired_public_feed_posts()` compares
-- `expires_at <= now()` and the client queries filter on `expires_at > now()`,
-- so both follow the new deadline automatically. The Cloudinary sweep for
-- expired photo posts is unchanged and still runs through
-- `cloudinary_deletion_queue` (202608250001_feed_photo_cloudinary_sweep.sql).
-- =============================================================================

begin;

-- 1. New rows: one week from creation.
alter table public.public_feed_posts
  alter column expires_at set default (now() + interval '7 days');

-- 2. The trigger that actually decides the value.
--
-- Replace-target guard: production can hold stale variants of this function
-- from a partial apply, and CREATE OR REPLACE cannot change a return type
-- (42P13). Dependency-free stale variants are dropped first; the live one is
-- kept because its trigger depends on it, and create-or-replace updates it in
-- place.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_public_feed_link'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;

create or replace function public.set_public_feed_link()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  profile_username text;
begin
  select username into profile_username from public.profiles where id = new.author_id;
  if profile_username is null then raise exception 'Profile username is required'; end if;
  new.whisper_link := '/u/' || profile_username;
  -- Insert only — see the header. Not coalesced against new.expires_at either:
  -- the feed's promise is one week, so a client-supplied value cannot extend it.
  if tg_op = 'INSERT' then
    new.expires_at := coalesce(new.created_at, now()) + interval '7 days';
  end if;

  return new;
end;
$$;

-- 3. Posts that are still live get the extra time they were promised under the
--    new rule. Rows whose deadline is ALREADY past are deliberately untouched:
--    they are expired, they are the cleanup function's to delete, and
--    resurrecting them here would put posts back into feeds that their authors
--    were told had gone.
update public.public_feed_posts
   set expires_at = created_at + interval '7 days'
 where expires_at > now()
   and expires_at < created_at + interval '7 days';

-- 3b. A reply cannot outlive the post it answers (buildPostTree() drops replies
--     whose parent is gone, so a reply that outlives its parent is an
--     unreachable row). Re-clamped after the extension above, since extending a
--     parent must not leave a child behind it. Guarded on the column existing,
--     because 202608020001_add_parent_post_id.sql may not be applied here.
do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'public_feed_posts'
       and column_name = 'parent_post_id'
  ) then
    update public.public_feed_posts child
       set expires_at = least(child.expires_at, parent.expires_at)
      from public.public_feed_posts parent
     where child.parent_post_id = parent.id
       and child.expires_at > parent.expires_at;
  end if;
end $$;

comment on column public.public_feed_posts.expires_at is
  'Deadline stamped by set_public_feed_link() on insert: created_at + 7 days. Posts past it are removed by cleanup_expired_public_feed_posts(), which queues any Cloudinary photo for destruction first.';

commit;
