-- Deleting your own photo post must destroy the photo, not just the row.
--
-- `cleanup_expired_public_feed_posts()` already queues a Cloudinary image when a
-- post expires (202608250001_feed_photo_cloudinary_sweep.sql). Deleting the post
-- yourself took the other path — `delete_own_feed_post()` removed the row and
-- left the asset in Cloudinary forever, so "delete" meant "hide from Whisper,
-- keep on the CDN". The URL stays valid for anyone who copied it.
--
-- Same queue, same reason: Postgres cannot sign a Cloudinary destroy call (the
-- secret is a server env var, deliberately not in the database), so it records
-- the URL in `cloudinary_deletion_queue` in the same transaction that deletes
-- the row, and `/api/cloudinary/sweep` drains it. Queueing before the delete
-- keeps the failure mode safe: a drain that never runs leaves an orphan (costs
-- storage) rather than a live post whose photo has been destroyed.
--
-- A photo post can carry up to four pictures: the primary on
-- `public_feed_posts.image_path` and up to three more in
-- `public_feed_post_photos`. Both are read before the row disappears, because
-- the gallery rows cascade with the post and would take their URLs with them.
-- =============================================================================

begin;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'delete_own_feed_post'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;

create or replace function public.delete_own_feed_post(p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_author uuid;
  v_image_path text;
begin
  if auth.uid() is null then
    return jsonb_build_object('success', false, 'error', 'unauthorized');
  end if;

  if p_post_id is null then
    return jsonb_build_object('success', false, 'error', 'invalid_post_id');
  end if;

  select author_id, image_path
    into v_author, v_image_path
    from public.public_feed_posts
   where id = p_post_id;

  if v_author is null then
    return jsonb_build_object('success', false, 'error', 'not_found');
  end if;

  if v_author <> auth.uid() then
    -- Only owner can delete own post. Admins use service_role and bypass RLS directly.
    return jsonb_build_object('success', false, 'error', 'forbidden');
  end if;

  -- Every picture this post carried, queued in the same transaction as the
  -- delete. Idempotent by primary key; anything that is not a Cloudinary URL is
  -- ignored here (the sweep only knows how to destroy those).
  insert into public.cloudinary_deletion_queue (url)
  select url
    from (
      select v_image_path as url
      union all
      -- Gallery photos cascade away with the post; their URLs must be queued
      -- before that happens or nothing is left to read them from.
      select photos.image_path
        from public.public_feed_post_photos photos
       where photos.post_id = p_post_id
    ) pictures
   where url is not null
     and url like 'https://res.cloudinary.com/%'
  on conflict (url) do nothing;

  -- Delete the post; cascade will handle children because this function is
  -- security definer (owner = postgres) and bypasses RLS on child tables.
  delete from public.public_feed_posts where id = p_post_id;

  if not found then
    return jsonb_build_object('success', false, 'error', 'not_found');
  end if;

  return jsonb_build_object('success', true, 'post_id', p_post_id);
end;
$$;

comment on function public.delete_own_feed_post(uuid) is
  'Deletes a public feed post owned by the caller, queueing each Cloudinary photo for destruction first. Security definer so cascade to likes/views/reports/etc bypasses RLS, but ownership is checked inside.';

revoke all on function public.delete_own_feed_post(uuid) from public, anon;
grant execute on function public.delete_own_feed_post(uuid) to authenticated, service_role;

commit;
