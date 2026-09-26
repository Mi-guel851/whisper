-- Per-post author identity choice. Existing posts remain anonymous by default;
-- the server writes an explicit value for new posts from either client.
begin;

alter table public.public_feed_posts
  add column if not exists is_anonymous boolean not null default true;

comment on column public.public_feed_posts.is_anonymous is
  'Whether this post uses the author’s anonymous name and generated avatar. True is the privacy-safe default.';

commit;
