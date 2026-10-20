-- ============================================================================
-- 202610210003_feed_gallery_guest_reads.sql
--
-- A GUEST MUST SEE ALL FOUR PHOTOS, not just the first.
--
-- `202610010001_verified_feed_photo_galleries.sql` granted the additional-photo
-- previews to `authenticated` only. The public feed itself is readable by
-- `anon` — that is the whole point of a shareable link, and the feed page
-- renders for a signed-out visitor — so a four-photo post opened by a guest
-- read `public_feed_posts.image_preview`, found no rows in the gallery table,
-- and rendered one photo. No error, no toast: the gallery just quietly became a
-- single photo, and the author (who had paid for the badge and 20 coins) had no
-- way to know their audience was seeing a third of the post.
--
-- This is the smallest possible widening: the same three columns the signed-in
-- reader gets — post id, order, blurred preview — under the same expiry and
-- blocking rules. `image_path` stays server-only for every role, so nothing
-- here reveals a Cloudinary key; full bytes still come from
-- `/api/feed/photo?post=<id>&index=<n>`, which applies its own checks.
--
-- Re-runnable: `grant` is idempotent and the policy is dropped first.
-- ============================================================================

begin;

grant select (post_id, image_index, image_preview)
  on table public.public_feed_post_photos to anon;

drop policy if exists "Guests can view extra feed photo previews" on public.public_feed_post_photos;
create policy "Guests can view extra feed photo previews"
  on public.public_feed_post_photos
  for select
  to anon
  using (
    exists (
      select 1
      from public.public_feed_posts p
      where p.id = public_feed_post_photos.post_id
        and p.expires_at > now()
        /* A guest has no identity to block against, so the only rule they add
           is expiry. Reported posts are hidden from them by the reader, not by
           this policy — `auth.uid()` is null for `anon` and a null comparison
           would hide every gallery. */
    )
  );

comment on policy "Guests can view extra feed photo previews" on public.public_feed_post_photos is
  'Signed-out feed readers may see a post''s extra photo previews while the post is live. image_path is still not granted.';

commit;
