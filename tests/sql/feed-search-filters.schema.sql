-- A STUB of the pieces the public-feed migrations touch, for the SQL checks in
-- this directory. Only the columns those migrations and their readers name are
-- here; the point is to run the real migration files against a real database,
-- not to reproduce Supabase.
--
-- `auth.uid()` is stubbed by the check script, once per scenario, to say who is
-- asking: the readers filter by it (blocked users, own votes) and
-- `edit_own_feed_post` checks authorship against it.

create schema if not exists auth;

create role anon;
create role authenticated;
create role service_role;

create table public.profiles (
  id uuid primary key,
  username text,
  is_verified boolean not null default false,
  verification_expires_at timestamptz
);

create table public.public_feed_posts (
  id uuid primary key,
  author_id uuid not null,
  body text not null,
  whisper_link text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  parent_post_id uuid,
  hidden boolean not null default false,
  view_count integer not null default 0,
  topic text,
  image_path text,
  image_preview text,
  poll_options text[],
  author_role text,
  featured boolean not null default false,
  is_anonymous boolean not null default true,
  quote_post_id uuid
);

create table public.blocked_users (user_id uuid, blocked_user_id uuid);
create table public.public_feed_reports (post_id uuid, reporter_id uuid);
create table public.public_feed_likes (post_id uuid, user_id uuid, created_at timestamptz default now());
create table public.public_feed_post_views (post_id uuid, viewer_id uuid);
create table public.public_feed_post_image_views (post_id uuid, viewer_id uuid);
create table public.public_feed_poll_votes (post_id uuid, user_id uuid, option_index integer);
create table public.public_feed_saves (post_id uuid, user_id uuid, created_at timestamptz default now());
