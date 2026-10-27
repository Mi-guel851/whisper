-- ===========================================================================
-- Forced password change after an admin reset.
--
-- Paired with 202610060002_admin_actions.sql and the Edge Function at
-- supabase/functions/admin-reset-password. Apply both, in order, before
-- deploying the function: the function writes the profile flag this file adds
-- and the audit row the next one creates, and it degrades loudly (not silently)
-- if either is missing.
--
-- WHAT IS NEW AND WHY
--
--   C1  `profiles.must_change_password` + `profiles.temp_password_set_at`.
--       An admin who resets someone's password has, until now, had no way to
--       make that temporary: the value they set was the account's real password
--       from that moment on, and it was known to two people. The flag is what
--       turns it back into a one-time secret. `temp_password_set_at` exists
--       because "must change" with no clock attached is a promise nobody keeps —
--       Part 5 of the brief expires it at 24 hours, and that needs a timestamp.
--
--   C2  `guard_profiles_password_flag`. The same shape as
--       `guard_profile_is_admin` (202608190002) and `guard_profile_verification`
--       (202609160001): a BEFORE INSERT OR UPDATE row trigger that decides who
--       may write the column, because the column cannot be protected by a
--       policy — `profiles`' UPDATE policies are row-level and are not in this
--       repository, so a new policy here would widen them for every column at
--       once. A trigger guards one column and nothing else.
--
--   C3  `admin_users_page` / `admin_users_count` rebuilt to carry the two new
--       columns and a `pending_reset` filter. Adding a column to a RETURNS
--       TABLE cannot be done with CREATE OR REPLACE, so both functions are
--       dropped first — the same move 202609080003 §P2 makes for exactly this
--       reason. Bodies are otherwise unchanged.
--
-- WHAT THE FLAG IS AND IS NOT
--
-- It is not a lock. `components/PasswordChangeGate.tsx` is what stops a flagged
-- account from using the app, and that is a client component reading a column —
-- the same honest caveat `lib/bans.ts` states about BanGate, for the same
-- reason: the session lives in localStorage, so there is no server-side gate
-- available to this app at all. A determined user with devtools open can clear
-- their own flag with one PATCH.
--
-- That is allowed on purpose, and C2 permits it explicitly. The alternative —
-- refusing the clear until the database can prove a new password was set — has
-- a failure mode worse than the hole: any deployment where the proof does not
-- hold leaves a real person permanently locked out of their own account with no
-- route out except contacting an admin. The thing that actually protects the
-- account is that the user chose a password the admin does not know. The flag
-- exists so they are asked to.
--
-- WHAT C2 DOES ENFORCE
--
--   • No client session can SET the flag. Only the service role can, which is
--     the Edge Function. Without this, "I have a temporary password" would be a
--     state any user could put someone else's account into — or, more mundanely,
--     a state a buggy client could set on itself and never clear.
--   • No client session can clear the flag on someone else's row.
--   • A signup cannot arrive pre-flagged.
--
-- Everything is idempotent and additive. No column is dropped, no existing
-- policy is weakened, no data is rewritten.
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- C1. The two columns.
--
-- `must_change_password` is nullable-by-default-then-not-null rather than plain
-- NOT NULL DEFAULT false: `add column ... not null default` rewrites nothing on
-- Postgres 11+, but the profiles table on a deployment that has drifted (see
-- the convergence block in 202609080003 §P1) may hold rows the default never
-- reached. Coalesce on the way in, then tighten.
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column if not exists must_change_password boolean default false;

alter table public.profiles
  add column if not exists temp_password_set_at timestamptz;

update public.profiles set must_change_password = false where must_change_password is null;

alter table public.profiles
  alter column must_change_password set default false;

alter table public.profiles
  alter column must_change_password set not null;

-- The 24-hour sweep in 202610060002 looks for a small set of rows: flagged,
-- older than a day. A partial index keeps that an index scan no matter how
-- large profiles becomes, and costs nothing for the rows it excludes — which is
-- all of them, in steady state.
create index if not exists profiles_pending_password_change_idx
  on public.profiles (temp_password_set_at)
  where must_change_password;


-- ---------------------------------------------------------------------------
-- C2. Who may write the flag.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'guard_profiles_password_flag'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.guard_profiles_password_flag()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Service role (the Edge Function) and migrations run with auth.uid() null.
  -- They are the only sanctioned writers of `true`, and the only writers of
  -- anyone's row but their own.
  if auth.uid() is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- Coerced rather than raised, exactly as guard_profile_is_admin does:
    -- signup inserts the profile row, and a hard error there would break
    -- account creation over a field no client sends.
    new.must_change_password := false;
    new.temp_password_set_at := null;
    return new;
  end if;

  -- Setting the flag is a privileged act. It is how an admin marks an account
  -- as holding a temporary password; a client that could set it could put
  -- itself (or, with any policy drift, someone else) into a state the panel
  -- reports as "pending reset" and the sweep eventually logs as expired.
  if new.must_change_password and not old.must_change_password then
    raise exception 'A temporary-password flag can only be set by Whisper staff.'
      using errcode = 'WH004';
  end if;

  -- Clearing it is the normal path out of /change-password, and it is allowed
  -- for one's own row only. See the header for why this is not gated on proof
  -- that a new password was actually set.
  if new.must_change_password is distinct from old.must_change_password
     or new.temp_password_set_at is distinct from old.temp_password_set_at then
    if auth.uid() is distinct from old.id then
      raise exception 'Another account''s password flag can only be changed by Whisper staff.'
        using errcode = 'WH004';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists guard_profiles_password_flag_trigger on public.profiles;
create trigger guard_profiles_password_flag_trigger
  before insert or update on public.profiles
  for each row execute function public.guard_profiles_password_flag();

revoke all on function public.guard_profiles_password_flag() from public, anon, authenticated;


-- ---------------------------------------------------------------------------
-- C3. Rebuild the two read models.
--
-- Dropped first because RETURNS TABLE changed. Every overload goes, whatever
-- signature an earlier session baked in — `create or replace` cannot reconcile
-- a different return type and would fail the whole migration instead.
-- ---------------------------------------------------------------------------

do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure::text as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('admin_users_page', 'admin_users_count')
  loop
    execute format('drop function %s cascade', r.sig);
  end loop;
exception when others then
  raise warning 'admin_users_page/count drop skipped: %', sqlerrm;
end $$;


do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_users_page'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_users_page(
  p_search      text    default null,
  p_status      text    default 'all',   -- all | active | banned | new | high_coins | recently_active | pending_reset
  p_limit       integer default 25,
  p_after_ts    timestamptz default null,
  p_after_id    uuid    default null
)
returns table (
  id                    uuid,
  username              text,
  display_name          text,
  email                 text,
  phone_number          text,
  dial_code             text,
  country               text,
  created_at            timestamptz,
  coin_balance          integer,
  status                text,
  last_sign_in          timestamptz,
  profile_done          boolean,
  must_change_password  boolean,
  temp_password_set_at  timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  page_size integer := greatest(1, least(coalesce(p_limit, 25), 100));
  needle    text    := nullif(btrim(coalesce(p_search, '')), '');
begin
  if auth.uid() is not null then
    raise exception 'admin_users_page is server-side only';
  end if;

  return query
  select
    p.id,
    p.username,
    p.display_name,
    u.email::text,
    p.phone_number,
    p.dial_code,
    p.country,
    p.created_at,
    coalesce(c.balance, 0)::integer,
    case
      when public.user_is_banned(p.id) then 'banned'
      else 'active'
    end::text,
    u.last_sign_in_at,
    p.profile_completed,
    coalesce(p.must_change_password, false),
    p.temp_password_set_at
  from public.profiles p
  left join auth.users u on u.id = p.id
  left join public.coins c on c.user_id = p.id
  where (
          needle is null
          or p.id::text = needle                       -- exact id
          or p.username ilike '%' || needle || '%'
          or coalesce(p.display_name, '') ilike '%' || needle || '%'
          or coalesce(u.email, '') ilike '%' || needle || '%'
          or replace(coalesce(p.phone_number, ''), ' ', '')
             like '%' || replace(needle, ' ', '') || '%'
        )
    and (
          p_status = 'all'
          or (p_status = 'active'  and not public.user_is_banned(p.id))
          or (p_status = 'banned'  and     public.user_is_banned(p.id))
          or (p_status = 'new'     and p.created_at >= now() - interval '7 days')
          or (p_status = 'high_coins' and coalesce(c.balance, 0) >= 500)
          or (p_status = 'recently_active' and u.last_sign_in_at >= now() - interval '24 hours')
          or (p_status = 'pending_reset' and coalesce(p.must_change_password, false))
        )
    and (
          p_after_ts is null
          or (p.created_at, p.id) < (p_after_ts, coalesce(p_after_id, '00000000-0000-0000-0000-000000000000'::uuid))
        )
  order by p.created_at desc, p.id desc
  limit page_size;
end;
$$;

-- Same filter set, same needle, so "showing 1–25 of N" cannot disagree with
-- the page above it.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_users_count'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_users_count(p_search text default null, p_status text default 'all')
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  needle text := nullif(btrim(coalesce(p_search, '')), '');
  total  integer;
begin
  if auth.uid() is not null then
    raise exception 'admin_users_count is server-side only';
  end if;

  select count(*)::integer into total
  from (
    select p.id
    from public.profiles p
    left join auth.users u on u.id = p.id
    left join public.coins c on c.user_id = p.id
    where (
            needle is null
            or p.id::text = needle
            or p.username ilike '%' || needle || '%'
            or coalesce(p.display_name, '') ilike '%' || needle || '%'
            or coalesce(u.email, '') ilike '%' || needle || '%'
            or replace(coalesce(p.phone_number, ''), ' ', '')
               like '%' || replace(needle, ' ', '') || '%'
          )
      and (
            p_status = 'all'
            or (p_status = 'active'  and not public.user_is_banned(p.id))
            or (p_status = 'banned'  and     public.user_is_banned(p.id))
            or (p_status = 'new'     and p.created_at >= now() - interval '7 days')
            or (p_status = 'high_coins' and coalesce(c.balance, 0) >= 500)
            or (p_status = 'recently_active' and u.last_sign_in_at >= now() - interval '24 hours')
            or (p_status = 'pending_reset' and coalesce(p.must_change_password, false))
          )
    limit 100000
  ) matched;

  return total;
end;
$$;


-- Re-apply the revocation 202609080003 §B5 applied to the originals. Dropping
-- and recreating a function resets its grants to the default, which on
-- Supabase means PUBLIC can execute — so this is not tidiness, it is the step
-- that keeps the rebuilt read models unreachable from a browser.
do $$
declare
  f text;
  signatures text[] := array[
    'public.admin_users_page(text, text, integer, timestamptz, uuid)',
    'public.admin_users_count(text, text)'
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
-- ROLLBACK NOTES
-- ===========================================================================
--   drop trigger if exists guard_profiles_password_flag_trigger on public.profiles;
--   drop function if exists public.guard_profiles_password_flag();
--   drop index if exists public.profiles_pending_password_change_idx;
--   -- restore admin_users_page / admin_users_count verbatim from
--   -- 202609080003_admin_schema_repair.sql before dropping the columns, or the
--   -- panel's Users table will fail on a select list that no longer matches.
--   alter table public.profiles drop column if exists temp_password_set_at;
--   alter table public.profiles drop column if exists must_change_password;
-- ===========================================================================
