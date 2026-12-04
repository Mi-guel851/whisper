-- ===========================================================================
-- 202612030007 — the legacy-gate latch, and the TOTP replay guard.
--
-- WHY THIS IS A SEVENTH MIGRATION
--
--   Two small things the console needs, neither of which changes the shape of
--   the four admin-schema migrations or the two additions before this one.
--
-- 1. admin_legacy_gate_open()
--
--   Until the console has an owner, the only way into /admin is the old gate:
--   a Supabase account on the email allowlist plus the shared admin PIN
--   (lib/admin/auth.ts). That is how the product has always worked, and it has
--   to keep working through the deploy, or nobody can insert the first row.
--
--   What must NOT happen is the old gate staying open afterwards, which is what
--   an environment variable someone forgets to set would produce: a parallel
--   admin surface with no roles, no TOTP and a shared secret. So the switch is
--   the data, not a variable. The moment `admin_users` has a row, the old gate
--   is closed — in the database, for every process, with nothing to remember.
--
--   `requireAdmin` calls this once a minute per process and treats "the function
--   does not exist" as open, because that is exactly the bootstrap state: the
--   console migrations have not been applied yet.
--
-- 2. admin_users.last_totp_step
--
--   A TOTP code is valid for its 30-second step (and, with the tolerance the
--   verifier uses, the one before it). Without a record of the last step that
--   was accepted, a code observed once — over a shoulder, in a proxy log, from
--   a phishing page that forwards it — works for as long as the step lasts.
--   Storing the step makes every code single-use.
--
-- IDEMPOTENT: add-column-if-not-exists, drop-overloads guard.
-- ===========================================================================

begin;

alter table public.admin_users
  add column if not exists last_totp_step bigint;

comment on column public.admin_users.last_totp_step is
  'The last TOTP time step accepted for this admin. A code whose step is not greater than this is refused, so a code can never be used twice.';

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_legacy_gate_open'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_legacy_gate_open()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (select 1 from public.admin_users);
$$;

revoke all on function public.admin_legacy_gate_open() from public, anon, authenticated;
grant execute on function public.admin_legacy_gate_open() to service_role;

-- ---------------------------------------------------------------------------
-- 3. admin_find_user_by_email
--
--   `admin-manage-admins` adds an admin by email address, and `auth.users` is
--   not reachable through PostgREST. The GoTrue admin API can list users, but
--   only a page at a time, so "find the account with this address" would mean
--   walking the whole user base per invitation. This does it in one indexed
--   lookup. Service-role only: it answers "does this account exist", which is
--   exactly the question a client must never be able to ask.
-- ---------------------------------------------------------------------------
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_find_user_by_email'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_find_user_by_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path = public, auth
as $$
  select u.id
  from auth.users u
  where lower(u.email) = lower(btrim(coalesce(p_email, '')))
  order by u.created_at
  limit 1;
$$;

revoke all on function public.admin_find_user_by_email(text) from public, anon, authenticated;
grant execute on function public.admin_find_user_by_email(text) to service_role;

commit;

-- ===========================================================================
-- VERIFY
--
--   select public.admin_legacy_gate_open();   -- true before the first admin row
--   insert into public.admin_users (user_id, role, email) values (...);
--   select public.admin_legacy_gate_open();   -- false, from then on
--
-- ROLLBACK
--   drop function if exists public.admin_find_user_by_email(text);
--   drop function if exists public.admin_legacy_gate_open();
--   alter table public.admin_users drop column if exists last_totp_step;
-- ===========================================================================
