-- Stub schema for tests/sql/native-rpc-repair.check.mjs
--
-- Reproduces the project behind the 2026-10-22 native report: the inbox and
-- feed tables exist, but the RPCs the native client calls first were never
-- created (or never reached PostgREST's schema cache), so every call
-- answered PGRST202 and the clients lived on their fallbacks. Only what
-- 202610220001_repair_native_rpc_surface.sql touches is modelled — and the
-- view ledgers are deliberately absent, as they were on that project.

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

create table if not exists public.conversations (
  id uuid primary key,
  user_a uuid not null references public.profiles(id) on delete cascade,
  user_b uuid not null references public.profiles(id) on delete cascade,
  user_a_last_read_at timestamptz,
  user_b_last_read_at timestamptz,
  last_message_at timestamptz,
  last_message_sender_id uuid
);

create table if not exists public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  content text not null default '',
  created_at timestamptz not null default now(),
  read_at timestamptz
);

-- No view_count column and no view ledgers: the state 202610200004/5 were
-- written for, and the reason impressions could not land.
create table if not exists public.public_feed_posts (
  id uuid primary key,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 day'
);
