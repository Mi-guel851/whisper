-- ============================================================================
-- 202610260001_login_activity.sql
--
-- ONE ACTIVITY LOG FOR EVERY PLATFORM.
--
--   The web activity page and the native one each kept a LOCAL list of
--   sign-ins (localStorage / AsyncStorage), so a phone and a browser never
--   agreed on where the account had been used. This table is the shared
--   truth: every client records its own launch/sign-in row, and every
--   client reads the same list, newest first.
--
--   Privacy: rows carry platform + coarse device/browser labels only - no
--   IPs, no coordinates. RLS confines every read and write to the owner.
-- ============================================================================

create table if not exists public.login_activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  platform text not null check (platform in ('web', 'android', 'ios')),
  device text,
  browser text,
  created_at timestamptz not null default now()
);

alter table public.login_activities enable row level security;

drop policy if exists "login activity is readable by its owner" on public.login_activities;
create policy "login activity is readable by its owner"
  on public.login_activities for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "login activity is writable by its owner" on public.login_activities;
create policy "login activity is writable by its owner"
  on public.login_activities for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "login activity is deletable by its owner" on public.login_activities;
create policy "login activity is deletable by its owner"
  on public.login_activities for delete
  to authenticated
  using (auth.uid() = user_id);

create index if not exists login_activities_owner_recent_idx
  on public.login_activities (user_id, created_at desc);

grant select, insert, delete on public.login_activities to authenticated;
