-- ===========================================================================
-- 202612030001 — admin_users: the role table for the /admin console.
--
-- WHAT THIS IS
--
--   One row per person who may open the admin console, and the role that
--   decides what they may do there. It is the ONLY source of admin status in
--   the product: no email list, no client-side flag, no environment variable.
--   The Edge Functions in supabase/functions/admin-* read this table with the
--   service role key and decide every request from it.
--
-- WHY THE FIRST ROW IS INSERTED BY HAND
--
--   Somebody has to be first, and the person who can run SQL in the Supabase
--   editor already holds the highest privilege there is. docs/ADMIN-ACCESS.md
--   has the exact statement. After that, /admin/team creates every other row
--   through `admin-manage-admins`, which is superadmin-only.
--
-- SECURITY
--
--   * Row Level Security is on and the only policy denies everything to every
--     client role. There is no SELECT policy, no INSERT policy, nothing: a
--     browser cannot learn that an account is an admin, let alone its role.
--   * The table privileges are revoked from public/anon/authenticated as well,
--     so a policy mistake has nothing to reach.
--   * A BEFORE trigger refuses every write that arrives with an `anon` or
--     `authenticated` JWT, even if a future migration were to add a policy by
--     accident. The service role (auth.role() = 'service_role') and the SQL
--     editor / migrations (auth.role() is null) are unaffected.
--
-- COLUMNS BEYOND THE BRIEF, AND WHY EACH ONE EXISTS
--
--   email              A copy of auth.users.email, written by the service role
--                      at login and when an admin is created. Display only —
--                      /admin/team and the audit trail name people by it, and
--                      it saves an auth round trip per request. Authorization
--                      never reads it; that is `user_id` and `role`.
--   last_login_at      Shown on /admin/team, and what "this account has been
--                      dormant" means.
--   last_login_ip      The most recent successful login address.
--   last_login_country Part 7 asks for a flag when an admin logs in from a new
--                      country, which needs the previous country to compare to.
--   notes              Free text a superadmin can leave on a row ("contractor,
--                      expires March").
--   updated_at         Maintained by trigger, so two Edge Functions writing the
--                      same row cannot disagree about when it last changed.
--
-- IDEMPOTENT: every statement is `if not exists`, `create or replace`, or a
-- drop-before-create. If `admin_users` already exists in the database (it was
-- never created by a migration in this repository), the create is skipped and
-- the column/index block below fills in anything missing.
-- ===========================================================================

begin;

create table if not exists public.admin_users (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  role text not null check (role in (
    'superadmin',
    'moderator',
    'support',
    'content',
    'finance',
    'analyst'
  )),
  is_active boolean not null default true,
  created_by uuid references public.admin_users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  email text,
  last_login_at timestamptz,
  last_login_ip text,
  last_login_country text,
  notes text,
  totp_secret text, -- AES-256-GCM ciphertext, never plain text
  totp_enabled boolean not null default false,
  failed_login_attempts int not null default 0,
  locked_until timestamptz,
  unique(user_id)
);

-- The table may predate this migration in a database that was built by hand.
-- Every column the console reads is added if it is missing; each statement is
-- a no-op when the CREATE above ran.
alter table public.admin_users
  add column if not exists role text,
  add column if not exists is_active boolean not null default true,
  add column if not exists created_by uuid,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists email text,
  add column if not exists last_login_at timestamptz,
  add column if not exists last_login_ip text,
  add column if not exists last_login_country text,
  add column if not exists notes text,
  add column if not exists totp_secret text,
  add column if not exists totp_enabled boolean not null default false,
  add column if not exists failed_login_attempts int not null default 0,
  add column if not exists locked_until timestamptz;

-- The role constraint, for a table that already existed without it. A table
-- created above already carries a constraint of this name (Postgres names an
-- inline column CHECK `<table>_<column>_check`), so the duplicate is caught and
-- ignored. Role values are validated again in every Edge Function; this is the
-- last line, not the first.
do $$
begin
  alter table public.admin_users
    add constraint admin_users_role_check
    check (role in (
      'superadmin', 'moderator', 'support', 'content', 'finance', 'analyst'
    ));
exception when duplicate_object then null;
end $$;

comment on table public.admin_users is
  'Who may open the /admin console and in which role. Service-role reads and writes only; no client role can see or write a row. totp_secret is encrypted with a server-side key and is never returned to a browser. email is a display copy of auth.users.email and is never used for authorization.';
comment on column public.admin_users.totp_secret is
  'AES-256-GCM ciphertext of the TOTP secret (base64: iv || ciphertext || tag). The key is ADMIN_TOTP_ENCRYPTION_KEY, held only by the Edge Functions.';

-- UNIQUE(user_id) is part of the brief. The CREATE above provides it as a
-- constraint; this index is the same guarantee for a table that already existed
-- without it, and is a no-op when the constraint's index already carries the
-- name. A duplicate user_id fails loudly here, which is the right outcome.
create unique index if not exists admin_users_user_id_key
  on public.admin_users (user_id);

-- The console lists admins by role and the login path looks a row up by its
-- auth user id (covered by the unique index above). The partial index keeps
-- "active admins by role" cheap without indexing deactivated rows.
create index if not exists admin_users_active_role_idx
  on public.admin_users (role)
  where is_active;

create index if not exists admin_users_locked_until_idx
  on public.admin_users (locked_until)
  where locked_until is not null;

alter table public.admin_users enable row level security;

-- CREATE POLICY has no IF NOT EXISTS, so a rerun over committed state needs
-- the drop first. The name is the one the brief specifies.
drop policy if exists "No direct client access to admin_users" on public.admin_users;
create policy "No direct client access to admin_users"
on public.admin_users for all
using (false)
with check (false);

revoke all on table public.admin_users from public, anon, authenticated;
grant all on table public.admin_users to service_role;

-- ---------------------------------------------------------------------------
-- updated_at, maintained by the database rather than by the Edge Functions.
-- ---------------------------------------------------------------------------
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_users_touch_updated_at'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_users_touch_updated_at()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists admin_users_touch_updated_at_trigger on public.admin_users;
create trigger admin_users_touch_updated_at_trigger
  before update on public.admin_users
  for each row execute function public.admin_users_touch_updated_at();

-- ---------------------------------------------------------------------------
-- The write guard. RLS and the revoked grants already deny a client; this is
-- the layer that survives a future policy mistake.
--
-- `auth.role()` is 'anon' or 'authenticated' for any request that carries a
-- user JWT, 'service_role' for the Edge Functions, and NULL in the SQL editor
-- and in migrations. So the SQL editor can still insert the first superadmin
-- row by hand, and no signed-in account can ever write one.
-- ---------------------------------------------------------------------------
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_users_refuse_client_writes'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_users_refuse_client_writes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated') then
    raise exception 'admin_users is written by the service role only'
      using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists admin_users_refuse_client_writes_trigger on public.admin_users;
create trigger admin_users_refuse_client_writes_trigger
  before insert or update or delete on public.admin_users
  for each row execute function public.admin_users_refuse_client_writes();

do $$
declare
  f text;
  signatures text[] := array[
    'public.admin_users_touch_updated_at()',
    'public.admin_users_refuse_client_writes()'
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
-- FIRST SUPERADMIN (one time, in the Supabase SQL editor — see docs/ADMIN-ACCESS.md)
--
--   insert into public.admin_users (user_id, role, email, notes)
--   values ('<your auth.users id>', 'superadmin', '<your email>', 'Owner');
--
-- ROLLBACK
--   drop trigger if exists admin_users_refuse_client_writes_trigger on public.admin_users;
--   drop trigger if exists admin_users_touch_updated_at_trigger on public.admin_users;
--   drop function if exists public.admin_users_refuse_client_writes();
--   drop function if exists public.admin_users_touch_updated_at();
--   drop policy if exists "No direct client access to admin_users" on public.admin_users;
--   drop table if exists public.admin_users;   -- only before any admin exists
-- ===========================================================================
