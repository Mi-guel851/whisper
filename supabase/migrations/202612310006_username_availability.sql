-- ============================================================================
-- 202612310006_username_availability.sql
--
-- Live username availability for every username field (web + native):
-- complete-profile, setup, signup-email and edit-profile check as the user
-- types instead of only failing at submit.
--
-- WHAT THIS ADDS
--   * username_availability(text[]) — one batched, RLS-safe probe. Returns
--     a boolean per normalized name and nothing else: no ids, no profile
--     data. Usernames are already a public namespace (whi-sper.me/@name),
--     so this enumerates nothing that a profile URL doesn't; the array is
--     capped at 16 names and clients debounce (~350ms) + batch suggestion
--     probes, which is the rate-limit story at this layer. If abuse ever
--     shows up, throttle at the edge/PostgREST — do not add per-row
--     bookkeeping here.
--   * Reserved system names (admin, whisper, support, route names…) read
--     as taken. The list mirrors RESERVED_USERNAMES in
--     shared/usernameAvailability.ts; tests pin the two together.
--   * username_reserved tombstones: a handle retired by rename or account
--     deletion is never reissued to a stranger (impersonation guard, same
--     idea as anon_name_reserved in 202612300002). Only names retired
--     AFTER this migration are tombstoned; nothing existing changes.
--   * The validate trigger now also refuses reserved/tombstoned names on
--     insert or actual username change, so an old client that never checks
--     cannot claim one either. The caller's own current name stays valid.
--
-- ROLLOUT — MANUAL APPLY, CLIENT FALLBACK
--   Until this is applied, clients fall back to the existing profiles
--   lookup (.in('username', …)); reserved names are still refused
--   client-side from the shared list. Tombstones only exist server-side,
--   so pre-migration a retired name can still be claimed — apply before
--   announcing rename-anytime behaviour.
--
-- Re-runnable: create table/function if not exists / or replace,
-- drop/create triggers.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Tombstones for usernames that have left `profiles`
-- ---------------------------------------------------------------------------
create table if not exists public.username_reserved (
  username text primary key,
  reserved_at timestamptz not null default now()
);
comment on table public.username_reserved is
  'Retired usernames (renamed away or account deleted). Never reissued. No user id is stored: the string is retired, the account is not remembered.';
alter table public.username_reserved enable row level security;
revoke all on table public.username_reserved from public, anon, authenticated;
grant select on table public.username_reserved to service_role;

create or replace function public.whisper_reserve_username()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.username is not null and btrim(old.username) <> '' then
      insert into public.username_reserved (username)
      values (lower(btrim(old.username)))
      on conflict (username) do nothing;
    end if;
    return old;
  end if;
  -- UPDATE: a rename retires the old handle the same way.
  if old.username is not null and btrim(old.username) <> ''
     and lower(btrim(new.username)) is distinct from lower(btrim(old.username)) then
    insert into public.username_reserved (username)
    values (lower(btrim(old.username)))
    on conflict (username) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.whisper_reserve_username() from public, anon, authenticated;

drop trigger if exists profiles_reserve_username on public.profiles;
create trigger profiles_reserve_username
  after delete or update of username on public.profiles
  for each row execute function public.whisper_reserve_username();

-- ---------------------------------------------------------------------------
-- 2. Reserved system names — mirror of shared/usernameAvailability.ts
-- ---------------------------------------------------------------------------
create or replace function public.whisper_username_is_reserved(p_username text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select lower(btrim(coalesce(p_username, ''))) = any (array[
    'admin', 'administrator', 'api', 'app', 'auth', 'banned', 'blog',
    'change_password', 'chat', 'coins', 'complete_profile', 'creator',
    'dashboard', 'discover', 'feed', 'forgot_password', 'friends', 'games',
    'help', 'help_center', 'home', 'inbox', 'legal', 'login', 'me',
    'moderator', 'notifications', 'official', 'people', 'post', 'premium',
    'privacy', 'profile', 'public_feed', 'root', 'saved', 'settings',
    'setup', 'signup', 'staff', 'support', 'system', 'terms', 'u', 'user',
    'users', 'verification', 'verified', 'whisper', 'whisper_official',
    'whispers'
  ])
$$;
revoke all on function public.whisper_username_is_reserved(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The batched availability probe
-- ---------------------------------------------------------------------------
create or replace function public.username_availability(p_usernames text[])
returns table (username text, available boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select candidate.name,
         candidate.name ~ '^[a-z0-9_.]{3,24}$'
           and not public.whisper_username_is_reserved(candidate.name)
           and not exists (
             select 1 from public.username_reserved r
              where r.username = candidate.name
           )
           and not exists (
             select 1 from public.profiles p
              where lower(btrim(p.username)) = candidate.name
                and p.id is distinct from auth.uid()
           ) as available
    from (
      select distinct lower(btrim(u)) as name
        from unnest(coalesce(p_usernames, array[]::text[])) as u
       limit 16
    ) as candidate
   where candidate.name <> ''
$$;

comment on function public.username_availability(text[]) is
  'Batched live username availability: normalized name -> available boolean. Reserved and tombstoned names read as taken; the caller''s own name reads as available. Returns no profile data.';
revoke all on function public.username_availability(text[]) from public;
grant execute on function public.username_availability(text[]) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Enforcement: reserved/tombstoned names cannot be claimed, even by a
--    client that never checks. Extends the 202612070001 validator; the
--    format rule and its error are unchanged.
-- ---------------------------------------------------------------------------
create or replace function public.whisper_validate_profile_username()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.username is null then return new; end if;
  if tg_op = 'UPDATE' and new.username is not distinct from old.username then return new; end if;
  if new.username !~ '^[a-z0-9_.]{3,24}$' then
    raise exception 'Username must be 3-24 characters: lowercase letters, numbers, underscores and dots only'
      using errcode = '22023';
  end if;
  if public.whisper_username_is_reserved(new.username) then
    raise exception 'That username is reserved'
      using errcode = '23505';
  end if;
  if exists (
    select 1 from public.username_reserved r
     where r.username = lower(btrim(new.username))
  ) then
    raise exception 'That username is already taken'
      using errcode = '23505';
  end if;
  return new;
end;
$$;

revoke all on function public.whisper_validate_profile_username() from public, anon, authenticated;

drop trigger if exists profiles_validate_username on public.profiles;
create trigger profiles_validate_username
  before insert or update of username on public.profiles
  for each row execute function public.whisper_validate_profile_username();

commit;
