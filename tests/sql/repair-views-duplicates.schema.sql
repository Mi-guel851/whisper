-- Stub schema for tests/sql/repair-views-duplicates.check.mjs
--
-- Reproduces a project in the state the report came from: several migrations
-- ran, several did not, and more than one trigger writes a notification for the
-- same event. Only what 202610200004_repair_views_and_duplicate_notifications.sql
-- touches is modelled.

create schema if not exists auth;
create schema if not exists public;

do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role anon; exception when duplicate_object then null; end $$;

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
  view_count integer not null default 0,
  parent_post_id uuid
);

create table if not exists public.public_feed_post_views (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, viewer_id)
);

-- The counter trigger already exists on a deployed database (202608030001).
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

create trigger public_feed_view_count_trigger
after insert or delete on public.public_feed_post_views
for each row execute function public.sync_public_feed_view_count();

-- Deliberately NO unique constraint here: that is why the duplicates could land.
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null,
  title text not null default '',
  body text,
  source_id uuid,
  metadata jsonb,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid,
  conversation_id uuid,
  content text
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid,
  recipient_id uuid,
  message text
);

create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid,
  receiver_id uuid
);

-- The edge-function bridge the legacy push trigger calls.
create or replace function public.post_to_edge_function(fn text, payload jsonb)
returns void language plpgsql as $$ begin return; end; $$;


-- ---------------------------------------------------------------------------
-- Writers. The canonical ones, the legacy one, and a hotfix nobody wrote down.
-- ---------------------------------------------------------------------------

create or replace function public.notify_new_public_feed_post()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, type, title, body, source_id)
  select p.id, 'public_feed', 'New public post', left(new.body, 120), new.id
  from public.profiles p
  where p.id <> new.author_id;
  return new;
end;
$$;

-- Whitelisted by 202610200001 but never attached by any migration in this repo.
create or replace function public.notify_public_feed_post()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, type, title, body, source_id)
  select p.id, 'public_feed', 'New public post', left(new.body, 120), new.id
  from public.profiles p
  where p.id <> new.author_id;
  return new;
end;
$$;

-- A name that appears in no whitelist anywhere: the case a name-based sweep
-- cannot see.
create or replace function public.hotfix_feed_push()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, type, title, body, source_id)
  select p.id, 'public_feed', 'New public post', left(new.body, 120), new.id
  from public.profiles p
  where p.id <> new.author_id;
  return new;
end;
$$;

create or replace function public.notify_feed_reply()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  return new;
end;
$$;

create or replace function public.notify_new_direct_message()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, type, title, source_id)
  values (new.sender_id, 'message', 'New Inbox Message', new.id);
  return new;
end;
$$;

create or replace function public.notify_new_whisper_record()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, type, title, source_id)
  values (new.recipient_id, 'whisper', 'New Anonymous Whisper', new.id);
  return new;
end;
$$;

create or replace function public.notify_friend_request_events()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  return new;
end;
$$;

-- The legacy broadcast path (20260819). Its function never mentions
-- `notifications`, so only the explicit drop can see it.
create or replace function public.deliver_feed_post_push()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.post_to_edge_function('notify-new-feed-post', jsonb_build_object('record', to_jsonb(new)));
  return new;
end;
$$;


-- ---------------------------------------------------------------------------
-- The trigger layout of a project that ran a different subset of migrations.
-- ---------------------------------------------------------------------------

create trigger public_feed_notification_trigger
  after insert on public.public_feed_posts
  for each row execute function public.notify_new_public_feed_post();

create trigger notify_public_feed_post_trigger
  after insert on public.public_feed_posts
  for each row execute function public.notify_public_feed_post();

create trigger hotfix_feed_trigger
  after insert on public.public_feed_posts
  for each row execute function public.hotfix_feed_push();

create trigger deliver_feed_post_push_trigger
  after insert on public.public_feed_posts
  for each row execute function public.deliver_feed_post_push();

create trigger feed_reply_notification_trigger
  after insert on public.public_feed_posts
  for each row execute function public.notify_feed_reply();

create trigger direct_message_notification_trigger
  after insert on public.direct_messages
  for each row execute function public.notify_new_direct_message();

-- The duplicate the 20260805 migration left behind on `messages`.
create trigger legacy_dm_notification_trigger
  after insert on public.direct_messages
  for each row execute function public.notify_new_direct_message();

create trigger whisper_notification_record_trigger
  after insert on public.messages
  for each row execute function public.notify_new_whisper_record();

create trigger whisper_notification_trigger
  after insert on public.messages
  for each row execute function public.notify_new_whisper_record();

create trigger friend_request_event_trigger
  after insert or update on public.friend_requests
  for each row execute function public.notify_friend_request_events();

-- A cleanup trigger on the same table an alert writer lives on. It mentions
-- `notifications` too; the sweep must not mistake it for a second writer.
create or replace function public.purge_friend_request_notification()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.notifications
   where type = 'friend_request' and source_id = old.id;
  return old;
end;
$$;

create trigger friend_request_delete_purge
  after delete on public.friend_requests
  for each row execute function public.purge_friend_request_notification();
