-- Public post captions/previews stay readable to guests, but storage paths do
-- not. 202610200005 granted anon table-wide SELECT on public_feed_posts and
-- public_feed_post_photos. That includes image_path: for Cloudinary uploads it
-- is a permanently fetchable URL, even for view-once photos. Column grants in
-- later migrations cannot override a table-level SELECT grant.
--
-- The web server first reads the post with anon/RLS, then uses its service role
-- to resolve the path for that authorized post. The feed clients and all public
-- RPC readers continue to use the non-secret columns/blurred previews.
-- Re-runnable; apply after 202610210003 (and re-apply if older guest migration
-- scripts are ever run again). No RLS policies, buckets or post data change.

begin;

do $$
declare safe_columns text;
begin
  if to_regclass('public.public_feed_posts') is not null then
    revoke select on table public.public_feed_posts from public, anon, authenticated;
    revoke select (image_path) on table public.public_feed_posts from public, anon, authenticated;
    -- Enumerate known public fields, rather than "everything but image_path":
    -- a future private column must not inherit anonymous SELECT by default.
    select string_agg(format('%I', column_name), ', ' order by ordinal_position)
      into safe_columns
      from information_schema.columns
      where table_schema = 'public' and table_name = 'public_feed_posts'
        and column_name = any(array[
          'id', 'author_id', 'body', 'whisper_link', 'created_at', 'expires_at',
          'parent_post_id', 'view_count', 'topic', 'image_preview', 'poll_options',
          'author_role', 'hidden', 'featured', 'quote_post_id', 'is_anonymous',
          'is_view_once', 'edited_at'
        ]);
    execute format('grant select (%s) on table public.public_feed_posts to anon, authenticated', safe_columns);
  end if;

  if to_regclass('public.public_feed_post_photos') is not null then
    revoke select on table public.public_feed_post_photos from public, anon, authenticated;
    revoke select (image_path) on table public.public_feed_post_photos from public, anon, authenticated;
    grant select (post_id, image_index, image_preview)
      on table public.public_feed_post_photos to anon, authenticated;
  end if;
end $$;

commit;
