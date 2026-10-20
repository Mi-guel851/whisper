-- Stub schema for tests/sql/feed-impressions.check.mjs
--
-- Only what 202610200003_feed_analytics_recording.sql touches: the feed table,
-- the per-viewer ledger, profiles for the foreign key, the roles the grants name,
-- and the realtime publication the migration adds to.

create schema if not exists auth;
create schema if not exists public;

do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create publication supabase_realtime; exception when duplicate_object then null; end $$;

create table if not exists auth.uid_source (id uuid);

create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid;
$$;

create table if not exists public.profiles (
  id uuid primary key
);

create table if not exists public.public_feed_posts (
  id uuid primary key,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 day',
  view_count integer not null default 0
);

create table if not exists public.public_feed_post_views (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, viewer_id)
);

-- The counter trigger already exists on a deployed database (202608030001).
-- The migration re-asserts it rather than introducing it, so the stub starts
-- with it in place.
create or replace function public.sync_public_feed_view_count()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.public_feed_posts set view_count = view_count + 1 where id = new.post_id;
    return new;
  end if;
  update public.public_feed_posts set view_count = greatest(0, view_count - 1) where id = old.post_id;
  return old;
end;
$$;

drop trigger if exists public_feed_view_count_trigger on public.public_feed_post_views;
create trigger public_feed_view_count_trigger
after insert or delete on public.public_feed_post_views
for each row execute function public.sync_public_feed_view_count();
