-- Expiring posts must take their GALLERY photos with them.
--
-- 202608250001_feed_photo_cloudinary_sweep.sql queues the primary
-- `public_feed_posts.image_path` when a post expires. It knows nothing about
-- `public_feed_post_photos`, the table added later for verified authors' extra
-- photos (202610010001), so a four-photo post that expired destroyed one image
-- and orphaned three in Cloudinary — the exact leak that sweep was written to
-- prevent, one table further out.
--
-- The queue is the same and for the same reason: Postgres cannot sign a
-- Cloudinary destroy (the secret is a server env var, deliberately absent from
-- the database), so it records URLs in `cloudinary_deletion_queue` in the same
-- transaction that deletes the posts, and `/api/cloudinary/sweep` drains it.
--
-- Ordering is unchanged and still the safe one: queue first, delete second. A
-- drain that never runs leaves an orphan (costs storage) rather than a live post
-- whose photo has been destroyed. The legacy `feed-photos` object-key branch is
-- untouched.
-- =============================================================================

begin;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'cleanup_expired_public_feed_posts'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;

create or replace function public.cleanup_expired_public_feed_posts()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  deleted_count integer;
begin
  -- 1. Primary photos on Cloudinary: hand off to the drainer.
  insert into public.cloudinary_deletion_queue (url)
  select image_path
    from public.public_feed_posts
   where expires_at <= now()
     and image_path is not null
     and image_path like 'https://res.cloudinary.com/%'
  on conflict (url) do nothing;

  -- 1b. Gallery photos of those same posts. Read before the cascade deletes
  --     them, which is why this insert precedes the DELETE below.
  insert into public.cloudinary_deletion_queue (url)
  select photos.image_path
    from public.public_feed_post_photos photos
    join public.public_feed_posts posts on posts.id = photos.post_id
   where posts.expires_at <= now()
     and photos.image_path is not null
     and photos.image_path like 'https://res.cloudinary.com/%'
  on conflict (url) do nothing;

  -- 2. Legacy `feed-photos` object keys: delete now, as before.
  delete from storage.objects
   where bucket_id = 'feed-photos'
     and name in (
       select image_path
         from public.public_feed_posts
        where expires_at <= now()
          and image_path is not null
          and image_path not like 'https://res.cloudinary.com/%'
     );

  -- 3. The posts themselves. Their gallery rows cascade with them.
  delete from public.public_feed_posts where expires_at <= now();
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

comment on function public.cleanup_expired_public_feed_posts() is
  'Deletes expired feed posts, queueing the primary and every gallery Cloudinary photo for destruction first. Returns the number of posts deleted.';

revoke all on function public.cleanup_expired_public_feed_posts() from public, anon, authenticated;
grant execute on function public.cleanup_expired_public_feed_posts() to service_role;

commit;
