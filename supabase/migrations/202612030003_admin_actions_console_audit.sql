-- ===========================================================================
-- 202612030003 — admin_actions: the audit trail for the /admin console.
--
-- WHAT THIS IS
--
--   `admin_actions` (202610060002) already records admin-initiated account
--   changes: who, what, which target, when, and a metadata blob. The console
--   needs more than that to be an audit trail an operator can answer
--   questions from — the role the admin held at the time, the IP and user
--   agent the request came from, the record that was touched, the value before
--   and after, and whether the attempt succeeded, failed, or was refused.
--
--   This migration adds those columns and nothing else. Every existing column,
--   index, policy and grant stays exactly as it is; the rows already in the
--   table are untouched (the new columns are nullable, or carry a constant
--   default that describes them truthfully: an old row is a successful action
--   that predates the console).
--
-- THE RLS QUESTION, AND WHY THE ANSWER IS A RESTRICTIVE POLICY
--
--   The brief asks for "RLS deny" on this table. The existing policy — a
--   SELECT for an allowlisted admin's own JWT, matched against the
--   `app.admin_emails` GUC — is an existing RLS policy, and the standing
--   instruction is not to modify one. So it stays, byte for byte.
--
--   What is new is the console's rows, and those must never be readable by a
--   client role: they carry IP addresses, user agents and before/after values
--   that have no business in a browser. A RESTRICTIVE policy gets that
--   without touching the old one. Postgres ANDs restrictive policies with the
--   permissive ones, so:
--
--     • a legacy row (`admin_user_id is null`) is visible exactly as before —
--       the restrictive policy passes and the existing policy decides;
--     • a console row (`admin_user_id is not null`) is invisible to every
--       client role no matter what any other policy says.
--
--   The service role and the SQL editor bypass RLS, which is how the Edge
--   Functions write and read the trail.
--
--   Writes were already impossible from a client: there is no INSERT, UPDATE
--   or DELETE policy, and those privileges are revoked. The restrictive policy
--   is deliberately SELECT-only so that `supabase/scripts/rls-audit.sql` check
--   10 ("no policy with a write command") keeps passing.
--
-- IDEMPOTENT: `add column if not exists`, do-blocked constraints, if-not-exists
-- indexes, drop-before-create on the policy.
-- ===========================================================================

begin;

alter table public.admin_actions
  add column if not exists admin_user_id uuid references public.admin_users(id) on delete set null,
  add column if not exists role text,
  add column if not exists ip_address text,
  add column if not exists user_agent text,
  add column if not exists old_value jsonb,
  add column if not exists new_value jsonb,
  add column if not exists target_table text,
  add column if not exists target_id text,
  add column if not exists status text not null default 'success';

-- ---------------------------------------------------------------------------
-- Constraints. Each is in its own block because a plpgsql EXCEPTION handler
-- rolls the whole block back to its start: one combined block would abandon
-- every constraint after the first duplicate.
-- ---------------------------------------------------------------------------

do $$
begin
  alter table public.admin_actions
    add constraint admin_actions_role_check
    check (role is null or role in (
      'superadmin', 'moderator', 'support', 'content', 'finance', 'analyst'
    ));
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.admin_actions
    add constraint admin_actions_status_check
    check (status in ('success', 'failed', 'blocked'));
exception when duplicate_object then null;
end $$;

-- Caps on the text a request can put into the trail. The Edge Functions
-- validate first; this is what keeps a hand-written request from storing a
-- megabyte of user agent.
do $$
begin
  alter table public.admin_actions
    add constraint admin_actions_field_lengths_check
    check (
      (ip_address is null or char_length(ip_address) <= 64)
      and (user_agent is null or char_length(user_agent) <= 512)
      and (target_table is null or char_length(target_table) <= 64)
      and (target_id is null or char_length(target_id) <= 128)
      and (role is null or char_length(role) <= 32)
    );
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------------
-- Indexes for the three questions the console asks.
-- ---------------------------------------------------------------------------

-- "What has this admin done" — /admin/audit filtered to one person, and the
-- per-admin rate-limit dashboards.
create index if not exists admin_actions_admin_user_id_idx
  on public.admin_actions (admin_user_id, created_at desc)
  where admin_user_id is not null;

-- "What failed or was refused" — the failed-login and denied-attempt views.
create index if not exists admin_actions_status_idx
  on public.admin_actions (status, created_at desc)
  where status <> 'success';

-- "What happened to this record" — the history shown on a user, a report or a
-- post. `target_id` is text because targets are not all uuids.
create index if not exists admin_actions_target_record_idx
  on public.admin_actions (target_table, target_id, created_at desc)
  where target_table is not null;

comment on column public.admin_actions.admin_user_id is
  'admin_users.id of the admin who acted. Null for rows written before the console existed.';
comment on column public.admin_actions.role is
  'The role the admin held when the action was taken. Never updated afterwards: a role change must not rewrite history.';
comment on column public.admin_actions.ip_address is
  'Client address the request came from, as the platform reported it.';
comment on column public.admin_actions.user_agent is
  'User agent string, capped at 512 characters.';
comment on column public.admin_actions.old_value is
  'State before the action, as JSON. Never contains a password, token, email or phone number.';
comment on column public.admin_actions.new_value is
  'State after the action, as JSON. Same rule as old_value.';
comment on column public.admin_actions.target_table is
  'Table the action touched (profiles, user_bans, public_feed_posts, reports, coins, announcements, admin_users, admin_sessions).';
comment on column public.admin_actions.target_id is
  'Primary key of the touched row, as text.';
comment on column public.admin_actions.status is
  'success — the action took effect; failed — it was attempted and did not; blocked — it was refused before it ran (wrong role, rate limit, lockout).';

-- ---------------------------------------------------------------------------
-- RLS: the console's rows are server-only. See the header for why this is a
-- restrictive SELECT policy and not a rewrite of the existing one.
-- ---------------------------------------------------------------------------

drop policy if exists "Admin console audit rows are server-only" on public.admin_actions;
create policy "Admin console audit rows are server-only"
on public.admin_actions
as restrictive
for select
to public
using (admin_user_id is null);

-- The Edge Functions write this table with the service role key. The role
-- normally inherits the privilege through Supabase's default privileges; this
-- states it so a table created under different defaults still works.
grant all on table public.admin_actions to service_role;

commit;

-- ===========================================================================
-- VERIFY, as `authenticated`, in the SQL editor
--
--   insert into public.admin_actions (action_type, admin_user_id, status)
--   values ('test', gen_random_uuid(), 'success');   -- denied: no INSERT policy
--
--   select count(*) from public.admin_actions;        -- only legacy rows, ever
--
-- ROLLBACK
--   drop policy if exists "Admin console audit rows are server-only" on public.admin_actions;
--   drop index if exists public.admin_actions_target_record_idx;
--   drop index if exists public.admin_actions_status_idx;
--   drop index if exists public.admin_actions_admin_user_id_idx;
--   alter table public.admin_actions
--     drop constraint if exists admin_actions_field_lengths_check,
--     drop constraint if exists admin_actions_status_check,
--     drop constraint if exists admin_actions_role_check,
--     drop column if exists admin_user_id,
--     drop column if exists role,
--     drop column if exists ip_address,
--     drop column if exists user_agent,
--     drop column if exists old_value,
--     drop column if exists new_value,
--     drop column if exists target_table,
--     drop column if exists target_id,
--     drop column if exists status;
-- ===========================================================================
