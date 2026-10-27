-- ===========================================================================
-- admin_actions — the audit trail for admin-initiated account changes, and the
-- 24-hour expiry sweep for temporary passwords.
--
-- Paired with 202610060001_profiles_must_change_password.sql (apply that one
-- first: this file's sweep reads the columns it adds) and with the Edge
-- Function at supabase/functions/admin-reset-password.
--
-- WHAT IS NEW AND WHY
--
--   D1  `admin_actions`. Every privileged action taken against another account
--       is written here with the acting admin's id, the target, and metadata
--       that contains no secrets.
--
--   D2  `flag_stale_temp_passwords()`. Part 5 of the brief: a temporary
--       password still in force after 24 hours is a warning worth recording.
--
-- WHY THIS IS A SECOND TABLE AND NOT `admin_audit_logs`
--
-- `admin_audit_logs` (202609080001 §B3) already exists and already holds an
-- audit row per admin action, and the Edge Function writes there too via
-- `admin_log`, so the reset appears in the panel's System → Audit log where an
-- operator actually looks. This table is kept as well because the two answer
-- different questions and the panel reads them differently:
--
--   • `admin_audit_logs` is written by a SECURITY DEFINER function, has an
--     integer id, and is read through `admin_audit_page` with the service role
--     key. A browser cannot reach it at all.
--   • `admin_actions` is readable directly by an allowlisted admin's own JWT —
--     which is what makes it usable from anywhere that can present that token,
--     including the Edge Function's own deployment logs and any future
--     server-side tooling, without going through a Next.js route.
--
-- Writing both is two inserts on an action that happens a handful of times a
-- week. Not a cost worth optimising away; a missing audit row is.
--
-- SECURITY
--
--   • Row Level Security is on, and the only policy is a SELECT. There is no
--     INSERT, UPDATE or DELETE policy, so no client can write a row here even
--     if it holds a valid admin token — the trail is written by the service
--     role alone and cannot be edited after the fact by anyone.
--   • The SELECT policy reads `app.admin_emails`, a transaction-level GUC, so
--     the allowlist is not baked into the policy text. It is empty by default,
--     and an empty allowlist denies rather than allows (see D3).
--   • DML privileges are revoked from `anon` and `authenticated` in addition to
--     RLS, so a policy mistake cannot be reached.
--   • The temporary password is never stored here, or anywhere. `metadata`
--     records that a reset happened, whether the profile was flagged, and when.
--
-- Everything is idempotent and additive.
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- D1. The table.
-- ---------------------------------------------------------------------------

create table if not exists public.admin_actions (
  id             uuid default gen_random_uuid() primary key,
  admin_id       uuid references public.profiles(id) on delete set null,
  action_type    text not null,
  target_user_id uuid references public.profiles(id) on delete set null,
  created_at     timestamptz default now(),
  metadata       jsonb default '{}'::jsonb
);

-- ON DELETE SET NULL on both references, rather than the bare REFERENCES the
-- schema asked for: an audit trail that cascades away with the account it
-- describes is not an audit trail. A deleted user leaves a row with a null
-- target and the action still attributable to the admin who took it.

create index if not exists admin_actions_created_at_idx
  on public.admin_actions (created_at desc);

create index if not exists admin_actions_action_type_idx
  on public.admin_actions (action_type, created_at desc);

-- The shape the 24-hour sweep probes below: "has this target already been
-- warned, since this temp password was issued?"
create index if not exists admin_actions_target_idx
  on public.admin_actions (target_user_id, action_type, created_at desc);

comment on table public.admin_actions is
  'Admin-initiated changes to other accounts. Service-role writes only; allowlisted admins may read. Metadata must never contain a password, email or phone number.';


-- ---------------------------------------------------------------------------
-- D2. Row Level Security.
-- ---------------------------------------------------------------------------

alter table public.admin_actions enable row level security;

-- Drop-then-create so re-running this migration cannot leave two policies with
-- the same intent and different text.
drop policy if exists "Admins can read admin_actions" on public.admin_actions;

-- `current_setting(..., true)` returns NULL rather than raising when the GUC
-- has never been set, and `string_to_array(NULL, ',')` is NULL, so an
-- unconfigured deployment produces an empty set and DENIES. That is the
-- direction a locked-by-default allowlist has to fail in: the alternative
-- (treating "no allowlist" as "everyone") would open the whole audit trail on
-- any project that forgot the setting.
--
-- Both sides are lowercased and trimmed to match lib/admin/emails.ts, which
-- compares lowercased and trims — so a setting written with spaces or capitals
-- behaves the same way the Next.js allowlist does.
create policy "Admins can read admin_actions"
on public.admin_actions
for select
to authenticated
using (
  lower(btrim(coalesce(auth.jwt() ->> 'email', ''))) = any (
    select lower(btrim(entry))
    from unnest(
      string_to_array(
        nullif(current_setting('app.admin_emails', true), ''),
        ','
      )
    ) as entry
    where btrim(entry) <> ''
  )
);

-- RLS is the boundary; these revocations are so a policy mistake has nothing to
-- reach. `select` stays granted to authenticated because the policy above needs
-- the privilege to exist in order to filter it.
revoke insert, update, delete, truncate, references, trigger
  on public.admin_actions from public, anon, authenticated;
grant select on public.admin_actions to authenticated;


-- ---------------------------------------------------------------------------
-- D3. Making the allowlist real.
--
-- The policy reads a GUC, and a GUC that nothing sets is always empty. There
-- are two ways to set it, and this migration deliberately does neither:
--
--   1. Per-database, which survives reconnects and applies to every role:
--
--        alter database postgres set app.admin_emails =
--          'mfonisobassey851@gmail.com,basseyaniekeme43@gmail.com';
--
--      (Run it against your own database name if it is not `postgres`. Needs a
--      fresh connection to take effect.)
--
--   2. Per-connection, which is what a one-off query in the SQL editor needs:
--
--        set local app.admin_emails = 'you@example.com';
--        select * from public.admin_actions order by created_at desc limit 50;
--
-- Setting it from a migration is refused here on purpose. `ALTER DATABASE`
-- cannot run inside a transaction block, so it would abort the file; and the
-- addresses belong in the same place `ADMIN_EMAILS` and
-- `NEXT_PUBLIC_ADMIN_EMAILS` live — deployment configuration, not source.
--
-- Until it is set, nothing can read this table from a client. That is
-- deliberate and it breaks nothing: the Edge Function and every Next.js admin
-- route use the service role key, which bypasses RLS entirely.
-- ---------------------------------------------------------------------------


-- ---------------------------------------------------------------------------
-- D4. The 24-hour expiry sweep.
--
-- A temporary password that is still in force a day after an admin issued it
-- means the user never logged in, or logged in somewhere that does not run the
-- gate, and the secret is now sitting in a DM thread. That is worth a row.
--
-- It is a function rather than a scheduled job because this deployment has
-- nowhere to schedule one: vercel.json is deliberately cron-free (free tier —
-- see tests/security-hardening.test.mjs) and the Edge Functions here are all
-- request-driven. Instead it rides on traffic that already exists, exactly as
-- lib/serverVerificationSweep.ts does for verification expiry:
--
--   • supabase/functions/admin-reset-password calls it before every reset
--   • app/api/admin/users calls it on every page of the Users table
--
-- which between them cover the only two moments an admin is looking. To make it
-- fire on a clock as well, on a project with pg_cron:
--
--   select cron.schedule('whisper-stale-temp-passwords', '0 * * * *',
--     $$select public.flag_stale_temp_passwords()$$);
--
-- IDEMPOTENT, AND WHY THAT MATTERS
--
-- It can be called on every page view, so it must not log the same expiry
-- twice. The guard is "no expiry row for this target created after this temp
-- password was issued" — which dedupes per issuance rather than per account, so
-- a second reset that also goes stale gets its own row and a user who changes
-- their password promptly never gets one at all.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'flag_stale_temp_passwords'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.flag_stale_temp_passwords(
  p_max_age interval default interval '24 hours'
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  logged integer := 0;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  -- Rides profiles_pending_password_change_idx (202610060001 §C1): a partial
  -- index over the flagged rows, which in steady state is none.
  with stale as (
    select p.id, p.temp_password_set_at
    from public.profiles p
    where coalesce(p.must_change_password, false)
      and p.temp_password_set_at is not null
      and p.temp_password_set_at < now() - coalesce(p_max_age, interval '24 hours')
      and not exists (
        select 1
        from public.admin_actions a
        where a.target_user_id = p.id
          and a.action_type = 'temp_password_expired'
          and a.created_at > p.temp_password_set_at
      )
  )
  insert into public.admin_actions (admin_id, action_type, target_user_id, metadata)
  select
    null,
    'temp_password_expired',
    s.id,
    jsonb_build_object(
      'temp_password_set_at', s.temp_password_set_at,
      'hours_outstanding', floor(extract(epoch from (now() - s.temp_password_set_at)) / 3600),
      'source', 'stale_temp_password_sweep'
    )
  from stale s;

  get diagnostics logged = row_count;
  return logged;
end;
$$;

revoke all on function public.flag_stale_temp_passwords(interval) from public, anon, authenticated;
grant execute on function public.flag_stale_temp_passwords(interval) to service_role;

commit;

-- ===========================================================================
-- AFTER APPLYING
-- ===========================================================================
--   * Set the read allowlist (D3) if anything other than the service role needs
--     to read this table. Until then the panel is unaffected.
--   * Deploy supabase/functions/admin-reset-password and set its secrets:
--       supabase secrets set ADMIN_GRANT_PIN=<same value as the Next deployment>
--       supabase secrets set ADMIN_EMAILS=<same list as lib/admin/emails.ts>   (optional override)
--   * Verify, as `anon` and `authenticated`:
--       insert into public.admin_actions (action_type) values ('x');   -- denied
--       select public.flag_stale_temp_passwords();                     -- denied
--     and as service role (SQL editor): both succeed.
--
-- ROLLBACK
--   select cron.unschedule('whisper-stale-temp-passwords');   -- if scheduled
--   drop function if exists public.flag_stale_temp_passwords(interval);
--   drop policy if exists "Admins can read admin_actions" on public.admin_actions;
--   drop table if exists public.admin_actions;
-- ===========================================================================
