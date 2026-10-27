-- Verified users may attach up to four ordinary photos to one root feed post.
-- The primary photo remains on public_feed_posts for compatibility; this table
-- stores only the additional photos. Storage paths are server-only, while
-- authenticated feed readers receive blurred previews and fetch full bytes via
-- /api/feed/photo?post=<id>&index=<n>.

create table if not exists public.public_feed_post_photos (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  image_index smallint not null check (image_index between 1 and 3),
  image_path text not null,
  image_preview text not null check (char_length(image_preview) <= 4000),
  created_at timestamptz not null default now(),
  primary key (post_id, image_index)
);

create index if not exists public_feed_post_photos_post_idx
  on public.public_feed_post_photos (post_id, image_index);

alter table public.public_feed_post_photos enable row level security;

-- Never expose Cloudinary paths to a client. Only the small blurred preview and
-- gallery order are available to signed-in feed readers; writes use service_role.
revoke all on table public.public_feed_post_photos from anon, authenticated;
grant select (post_id, image_index, image_preview)
  on table public.public_feed_post_photos to authenticated;
grant all on table public.public_feed_post_photos to service_role;

drop policy if exists "Readers can view extra feed photo previews" on public.public_feed_post_photos;
create policy "Readers can view extra feed photo previews"
  on public.public_feed_post_photos
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.public_feed_posts p
      where p.id = public_feed_post_photos.post_id
        and p.expires_at > now()
        and not exists (
          select 1
          from public.blocked_users b
          where (b.user_id = auth.uid() and b.blocked_user_id = p.author_id)
             or (b.user_id = p.author_id and b.blocked_user_id = auth.uid())
        )
        and not exists (
          select 1
          from public.public_feed_reports r
          -- reporter_id, not user_id: public_feed_reports keys the reporter
          -- as reporter_id (202608220003, re-guaranteed by 202609080003).
          -- Every other reference in the repo uses it; this one didn't, and
          -- 42703 halted the production push here.
          where r.post_id = p.id and r.reporter_id = auth.uid()
        )
    )
  );

comment on table public.public_feed_post_photos is
  'Additional ordinary feed photos for verified authors; image_path is never granted to client roles.';
comment on column public.public_feed_post_photos.image_index is
  'Zero-based gallery order is reserved for public_feed_posts.image_path; this table stores indexes 1 through 3.';
