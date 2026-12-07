-- ===========================================================================
-- 202612030002 — admin_sessions: admin console sessions, separate from the
-- user sessions in auth.sessions.
--
-- WHAT THIS IS
--
--   When an admin signs in at /admin/login, `admin-login` mints a 64-byte
--   random token, stores only its bcrypt hash in `session_token_hash`, and
--   returns the token to the browser, which keeps it in an httpOnly cookie
--   called `X-Admin-Token` (path=/admin, SameSite=Strict). Every later request
--   is checked against this table. Signing out of the user app does not end an
--   admin session and signing out of the admin console does not end the user
--   session — they are two separate worlds on purpose.
--
-- THE `session_token` COLUMN
--
--   The brief lists both `session_token` and `session_token_hash`, and Part 7
--   says the bcrypt hash is "stored only". Those two sentences cannot both be
--   taken literally: a table that stores the token next to its hash stores a
--   credential in plain text. So the column exists, and it is never written —
--   a CHECK constraint makes that a property of the schema rather than a
--   promise in a comment.
--
--   A bcrypt hash is salted, so it cannot be looked up by value: finding a row
--   means hashing a candidate and comparing, which needs the row first. The
--   console therefore needs a deterministic lookup column. It is not one the
--   brief named, so it is called `token_lookup`, and it is SHA-256 of the token.
--
--   SHA-256 of a 64-byte random token is not a guessable value, so knowing it
--   does not let anyone log in; but a SHA-256 is also not a secret worth
--   keeping. `token_lookup` is treated as service-role-only and is never
--   returned to a browser. The credential that matters is the bcrypt hash.
--
-- EXPIRY
--
--   Eight hours, measured from the last request. An idle session dies after
--   eight hours; a session in use is extended on activity, which is what
--   "refresh on activity" on the cookie is for. The extension stops at 24
--   hours after `created_at` no matter how busy the admin is, so a stolen
--   cookie has a bounded life and a long shift still ends with a fresh login.
--   Both numbers are enforced by `admin_touch_session`, not by the Edge
--   Function, so no caller can extend a session past the cap.
--
-- ADDITIONS TO THE BRIEF'S SHAPE
--
--   `token_lookup`    — see above.
--   `country`         — Part 7 wants a new-country flag on login; the session
--                       records where it was opened.
--   `last_active_at`  — /admin/settings shows when each session was last used,
--                       and it is what the sliding expiry is measured from.
--
-- SECURITY
--
--   RLS denies everything to every client role and the grants are revoked, so
--   a browser cannot list sessions, cannot see whether a token exists, and
--   cannot revoke anything. Only the admin-* Edge Functions touch this table.
--
-- IDEMPOTENT: `if not exists` on the table and indexes, drop-before-create on
-- the policy and triggers, drop-overloads guards on the functions.
-- ===========================================================================

begin;

create table if not exists public.admin_sessions (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references public.admin_users(id) on delete cascade,
  session_token text check (session_token is null),
  session_token_hash text not null,
  token_lookup text not null unique,
  ip_address text,
  user_agent text,
  country text,
  created_at timestamptz not null default now(),
  last_active_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '8 hours'),
  revoked boolean not null default false,
  revoked_at timestamptz,
  revoked_reason text,
  constraint admin_sessions_expiry_after_creation
    check (expires_at > created_at),
  constraint admin_sessions_revoked_fields_consistent
    check ((revoked and revoked_at is not null) or (not revoked and revoked_at is null))
);

comment on table public.admin_sessions is
  'Admin console sessions. Separate from auth.sessions on purpose: an admin session is short-lived, IP- and user-agent-bound, and revocable from /admin/settings. Read and written only by the admin-* Edge Functions.';
comment on column public.admin_sessions.session_token is
  'Reserved and always NULL: the raw token is never stored. The credential is session_token_hash (bcrypt); rows are found by token_lookup (SHA-256). Never write a value here and never authenticate against this column.';
comment on column public.admin_sessions.session_token_hash is
  'bcrypt hash of the 64-byte session token. Never leaves the server.';
comment on column public.admin_sessions.token_lookup is
  'SHA-256 of the session token, used only to find the candidate row. Not a credential: it cannot be used to log in and it is never returned to a browser.';

create index if not exists admin_sessions_admin_user_id_idx
  on public.admin_sessions (admin_user_id, created_at desc);

create index if not exists admin_sessions_active_expiry_idx
  on public.admin_sessions (expires_at)
  where not revoked;

alter table public.admin_sessions enable row level security;

drop policy if exists "No direct client access to admin_sessions" on public.admin_sessions;
create policy "No direct client access to admin_sessions"
on public.admin_sessions for all
using (false)
with check (false);

revoke all on table public.admin_sessions from public, anon, authenticated;
grant all on table public.admin_sessions to service_role;

-- ---------------------------------------------------------------------------
-- Keep the revocation columns consistent: a row that says `revoked` must say
-- when, and a row that is not revoked must not carry a revocation time.
-- ---------------------------------------------------------------------------
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_sessions_stamp_revoked'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_sessions_stamp_revoked()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.revoked and not coalesce(old.revoked, false) then
    new.revoked_at := coalesce(new.revoked_at, now());
    new.revoked_reason := coalesce(nullif(btrim(new.revoked_reason), ''), 'revoked');
  elsif not new.revoked then
    new.revoked_at := null;
    new.revoked_reason := null;
  end if;
  return new;
end;
$$;

drop trigger if exists admin_sessions_stamp_revoked_trigger on public.admin_sessions;
create trigger admin_sessions_stamp_revoked_trigger
  before insert or update on public.admin_sessions
  for each row execute function public.admin_sessions_stamp_revoked();

-- ---------------------------------------------------------------------------
-- Client-write guard, same shape as the one on admin_users. A signed-in user
-- JWT can never create, extend, or revoke an admin session.
-- ---------------------------------------------------------------------------
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_sessions_refuse_client_writes'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_sessions_refuse_client_writes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated') then
    raise exception 'admin_sessions is written by the service role only'
      using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists admin_sessions_refuse_client_writes_trigger on public.admin_sessions;
create trigger admin_sessions_refuse_client_writes_trigger
  before insert or update or delete on public.admin_sessions
  for each row execute function public.admin_sessions_refuse_client_writes();

-- ---------------------------------------------------------------------------
-- The sliding expiry, in the database so that no caller can bend it.
--
-- `admin-verify-session` calls this at most once a minute per session (when
-- `last_active_at` is older than that), so a busy admin does not cost a write
-- per request. The returned timestamp is what the middleware puts in the
-- cookie's Max-Age, which is why the cookie and the row cannot disagree.
-- ---------------------------------------------------------------------------
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_touch_session'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_touch_session(p_session_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expires timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role only' using errcode = '42501';
  end if;

  update public.admin_sessions
     set last_active_at = now(),
         expires_at = least(
           now() + interval '8 hours',
           created_at + interval '24 hours'
         )
   where id = p_session_id
     and not revoked
   returning expires_at into v_expires;

  return v_expires;
end;
$$;

-- ---------------------------------------------------------------------------
-- Housekeeping: drop sessions that expired more than 30 days ago. The console
-- calls this from `admin-verify-session` (it is cheap and needs no schedule),
-- and a superadmin can call it by hand from the SQL editor.
-- ---------------------------------------------------------------------------
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_purge_expired_sessions'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_purge_expired_sessions(
  p_older_than interval default interval '30 days'
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  removed integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role only' using errcode = '42501';
  end if;
  delete from public.admin_sessions
   where expires_at < now() - p_older_than;
  get diagnostics removed = row_count;
  return removed;
end;
$$;

do $$
declare
  f text;
  signatures text[] := array[
    'public.admin_sessions_stamp_revoked()',
    'public.admin_sessions_refuse_client_writes()',
    'public.admin_touch_session(uuid)',
    'public.admin_purge_expired_sessions(interval)'
  ];
begin
  foreach f in array signatures loop
    begin
      execute format('revoke all on function %s from public', f);
      execute format('revoke all on function %s from anon', f);
      execute format('revoke all on function %s from authenticated', f);
      execute format('grant execute on function %s to service_role', f);
    exception when others then
      raise warning 'Grant step skipped for %: %', f, sqlerrm;
    end;
  end loop;
end $$;

commit;

-- ===========================================================================
-- ROLLBACK
--   drop trigger if exists admin_sessions_refuse_client_writes_trigger on public.admin_sessions;
--   drop trigger if exists admin_sessions_stamp_revoked_trigger on public.admin_sessions;
--   drop function if exists public.admin_touch_session(uuid);
--   drop function if exists public.admin_purge_expired_sessions(interval);
--   drop function if exists public.admin_sessions_refuse_client_writes();
--   drop function if exists public.admin_sessions_stamp_revoked();
--   drop policy if exists "No direct client access to admin_sessions" on public.admin_sessions;
--   drop table if exists public.admin_sessions;
-- ===========================================================================
