-- ===========================================================================
-- Paid verification (40 coins -> 7 days, ADMIN-APPROVED), feed moderation,
-- server-side rate limiting for friend requests / public posting, and the
-- supporting admin read models.
--
-- THE BUSINESS RULE THIS FILE EXISTS TO ENFORCE
--
--   pay 40 coins -> application PENDING -> moderator review -> approved?
--   badge active for exactly 7 days -> expired -> apply again.
--
-- Payment alone can NEVER activate the badge. The only writer of
-- `profiles.is_verified` / `profiles.verification_expires_at` is the
-- service-role-only `approve_verification_application` RPC (plus the
-- expiration sweep clearing them), and a trigger on `profiles` refuses any
-- client session that touches those two columns. A client cannot self-verify,
-- extend, backdate or renew — renewal is a brand-new application with a
-- brand-new 40-coin debit.
--
-- Every function here states who may execute it. The admin ones follow the
-- pattern 202608190004 established for `admin_grant_coins`: EXECUTE revoked
-- from public/anon/authenticated, granted to service_role only, authorization
-- completed per-request by lib/admin/auth.ts (validated session + allowlisted
-- email + PIN).
--
-- Idempotent and additive. Safe to re-run.
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- V1. Profiles: the two verification columns, and the trigger that makes them
--     server-writable only.
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column if not exists is_verified boolean not null default false;

alter table public.profiles
  add column if not exists verification_expires_at timestamptz;

-- A true badge always carries its own death date. The expiration sweep and the
-- UI both treat `is_verified` as meaningless without a live timestamp, but the
-- constraint makes "verified forever" unrepresentable in the first place.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_verified_needs_expiry'
  ) and not exists (
    select 1 from public.profiles
    where not (is_verified = false or verification_expires_at is not null)
  ) then
    alter table public.profiles
      add constraint profiles_verified_needs_expiry
      check (is_verified = false or verification_expires_at is not null);
  end if;
end $$;

-- The columns are deliberately NOT added to the per-column grants rebuilt by
-- 202609100002: no client role may SELECT or UPDATE them directly. Clients
-- learn their own state through `my_verification_status()` and anybody else's
-- public state through `profile_is_verified_by_username(...)` — both definer
-- functions that disclose exactly one fact.
--
-- Belt and braces anyway: a client session that somehow reaches an UPDATE
-- (policy drift, a future careless grant) is refused here.

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'guard_profile_verification'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.guard_profile_verification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Service role and migrations run with auth.uid() null; they are the only
  -- sanctioned writers (the approval RPC, the expiration sweep).
  if auth.uid() is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- A signup cannot arrive pre-verified.
    new.is_verified := false;
    new.verification_expires_at := null;
    return new;
  end if;

  if new.is_verified is distinct from old.is_verified
     or new.verification_expires_at is distinct from old.verification_expires_at then
    raise exception 'Verification state can only be changed by Whisper moderators.'
      using errcode = 'WH003';
  end if;

  return new;
end;
$$;

drop trigger if exists guard_profile_verification_trigger on public.profiles;
create trigger guard_profile_verification_trigger
  before insert or update on public.profiles
  for each row execute function public.guard_profile_verification();

revoke all on function public.guard_profile_verification() from public, anon, authenticated;


-- ---------------------------------------------------------------------------
-- V2. verification_applications — the review queue.
-- ---------------------------------------------------------------------------

create table if not exists public.verification_applications (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users(id) on delete cascade,
  status           text not null default 'pending'
                   check (status in ('pending', 'approved', 'rejected', 'expired')),
  -- The price is a constant of the product, not a parameter: the check means a
  -- malformed or forged insert cannot carry any other number.
  amount_paid      integer not null check (amount_paid = 40),
  submitted_at     timestamptz not null default now(),
  reviewed_at      timestamptz,
  reviewed_by      uuid references auth.users(id) on delete set null,
  rejection_reason text,
  activated_at     timestamptz,
  expires_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  -- A verdict is a completed review: reviewer and timestamp travel together.
  constraint verification_applications_reviewer_needs_timestamp
    check (reviewed_by is null or reviewed_at is not null),
  -- The badge window is always forward in time.
  constraint verification_applications_expiry_after_activation
    check (activated_at is null or expires_at is null or expires_at > activated_at),
  -- Approval is the only status that activates a badge, and activation is
  -- meaningless without its full window.
  constraint verification_applications_approved_is_complete
    check (status <> 'approved' or (activated_at is not null and expires_at is not null)),
  -- Rejections carry a reviewed_at like every other verdict.
  constraint verification_applications_rejected_is_reviewed
    check (status <> 'rejected' or reviewed_at is not null)
);

comment on table public.verification_applications is
  'Paid verification requests. 40 coins buys a REVIEW, never a badge: rows start pending and only the admin approval RPC turns them into active verification.';

-- One pending application per user. This single index is what makes
-- double-clicking "Apply & Pay" and double-submitting the route both lose:
-- the second insert violates it and the whole purchase transaction rolls back,
-- coins included.
create unique index if not exists verification_applications_one_pending_per_user
  on public.verification_applications (user_id)
  where status = 'pending';

create index if not exists verification_applications_user_history_idx
  on public.verification_applications (user_id, submitted_at desc);

create index if not exists verification_applications_queue_idx
  on public.verification_applications (status, submitted_at asc);

-- Generic updated_at maintenance for the new tables.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'touch_updated_at'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists verification_applications_touch on public.verification_applications;
create trigger verification_applications_touch
  before update on public.verification_applications
  for each row execute function public.touch_updated_at();

alter table public.verification_applications enable row level security;

-- Default deny; the one thing a user may do is read their OWN applications
-- (status UI + history). Insert is RPC-only (the purchase), update and delete
-- are admin/service-only. The approve/reject RPCs run as service_role and are
-- not subject to these policies.
drop policy if exists "Users can read own verification applications" on public.verification_applications;
create policy "Users can read own verification applications"
  on public.verification_applications
  for select using (auth.uid() = user_id);


-- ---------------------------------------------------------------------------
-- V3. Notifications accept the verification category.
-- ---------------------------------------------------------------------------

alter table public.notifications drop constraint if exists notifications_type_check;
do $$
begin
  if not exists (
    select 1 from public.notifications
    where not (type in ('message', 'friend_request', 'public_feed', 'whisper',
                        'reply', 'coin_transfer', 'call', 'verification'))
  ) then
    alter table public.notifications add constraint notifications_type_check
      check (type in ('message', 'friend_request', 'public_feed', 'whisper',
                      'reply', 'coin_transfer', 'call', 'verification'));
  else
    raise notice 'catch-up: notifications_type_check left dropped - existing rows predate its value set';
  end if;
end $$;


-- ---------------------------------------------------------------------------
-- V4. Verification predicates the rest of the app (and the feed readers) use.
-- ---------------------------------------------------------------------------

-- One boolean, index-probe cheap, safe to call from triggers and RPCs.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'user_is_verified'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.user_is_verified(target uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select target is not null
     and exists (
       select 1 from public.profiles p
       where p.id = target
         and p.is_verified
         and p.verification_expires_at is not null
         and p.verification_expires_at > now()
     )
$$;

comment on function public.user_is_verified(uuid) is
  'True only while the account has moderator-approved verification that has not expired. The expiration timestamp is ALWAYS part of the check; the boolean alone is never trusted.';

revoke all on function public.user_is_verified(uuid) from public;
grant execute on function public.user_is_verified(uuid) to authenticated, service_role;

-- The public badge check for /u/[username]. Reachable by anon because shared
-- Whisper links are opened by signed-out visitors; it discloses exactly one
-- boolean about a username that is already public by existing on that page.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'profile_is_verified_by_username'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.profile_is_verified_by_username(uname text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where lower(p.username) = lower(btrim(coalesce(uname, '')))
      and p.is_verified
      and p.verification_expires_at is not null
      and p.verification_expires_at > now()
  )
$$;

revoke all on function public.profile_is_verified_by_username(text) from public;
grant execute on function public.profile_is_verified_by_username(text) to anon, authenticated, service_role;

-- Batch lookup for feed pages: of these author ids, which are verified right
-- now. One round trip per loaded page, answer computed by the server, capped
-- so a forged call cannot walk the table.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'verified_author_ids'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.verified_author_ids(ids uuid[])
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  with targets as (
    select distinct x as uid from unnest(ids) x limit 200
  )
  select p.id
  from public.profiles p
  join targets t on t.uid = p.id
  where p.is_verified
    and p.verification_expires_at is not null
    and p.verification_expires_at > now()
$$;

revoke all on function public.verified_author_ids(uuid[]) from public;
grant execute on function public.verified_author_ids(uuid[]) to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- V5. The purchase. Atomic: wallet debit, application row, ledger row and the
--     "submitted" notification commit together or not at all.
-- ---------------------------------------------------------------------------

-- NOTE (202609170002): this function declared its parameter as `user_id` and
-- used it unqualified beside columns of the same name. PL/pgSQL's default
-- `variable_conflict = error` made every call raise 42702
-- (column reference "user_id" is ambiguous) before any coin moved, so no
-- application could ever be submitted. The parameter is now `target_user` (the
-- convention `ensure_coin_wallet` already uses) and every statement is aliased.
-- Kept correct here so a fresh replay of the migrations never recreates the
-- broken variant.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'purchase_verification_application'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.purchase_verification_application(target_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_application_id uuid;
  v_balance integer;
begin
  -- The caller may only buy a review for THEMSELVES. The parameter exists so
  -- the route can be explicit; it is never trusted — it must equal the
  -- validated session's user id.
  if auth.uid() is null or auth.uid() <> target_user then
    return jsonb_build_object('success', false, 'error', 'unauthorized');
  end if;

  if not exists (select 1 from public.profiles p where p.id = target_user) then
    return jsonb_build_object('success', false, 'error', 'user_not_found');
  end if;

  -- Locked for the duration of the transaction: two racing "Apply & Pay" taps
  -- serialize here instead of both reading "no pending application".
  perform 1 from public.profiles p where p.id = target_user for update;

  if public.user_is_verified(target_user) then
    return jsonb_build_object('success', false, 'error', 'already_verified');
  end if;

  if exists (
    select 1 from public.verification_applications a
    where a.user_id = target_user and a.status = 'pending'
  ) then
    return jsonb_build_object('success', false, 'error', 'already_pending');
  end if;

  perform public.ensure_coin_wallet(target_user);

  update public.coins c
     set balance = c.balance - 40, updated_at = now()
   where c.user_id = target_user and c.balance >= 40
  returning c.balance into v_balance;

  if v_balance is null then
    return jsonb_build_object('success', false, 'error', 'insufficient_coins');
  end if;

  insert into public.verification_applications (user_id, status, amount_paid)
  values (target_user, 'pending', 40)
  returning id into v_application_id;

  insert into public.coin_transactions (user_id, transaction_type, amount, description, metadata)
  values (target_user, 'spend', -40, 'Verification application',
          jsonb_build_object('application_id', v_application_id));

  insert into public.notifications (user_id, type, title, body, source_id)
  values (
    target_user,
    'verification',
    'Verification application submitted',
    'Your verification application has been submitted and is awaiting review by Whisper Officials.',
    v_application_id
  )
  on conflict do nothing;

  return jsonb_build_object(
    'success', true,
    'application_id', v_application_id,
    'status', 'pending',
    'balance', v_balance
  );
end;
$$;

comment on function public.purchase_verification_application(uuid) is
  'Deducts exactly 40 coins and opens a pending verification application, atomically. Grants nothing: the badge stays off until an admin approves.';

revoke all on function public.purchase_verification_application(uuid) from public, anon;
grant execute on function public.purchase_verification_application(uuid) to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- V6. The caller's own verification state + history, for the status UI.
--     Definer so it can read the ungranted profile columns; it returns only
--     the caller's own rows.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'my_verification_status'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.my_verification_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_verified boolean;
  v_expires timestamptz;
  v_latest public.verification_applications%rowtype;
begin
  if auth.uid() is null then
    return jsonb_build_object('success', false, 'error', 'unauthorized');
  end if;

  select p.is_verified, p.verification_expires_at
    into v_verified, v_expires
  from public.profiles p
  where p.id = auth.uid();

  select *
    into v_latest
  from public.verification_applications a
  where a.user_id = auth.uid()
  order by a.submitted_at desc
  limit 1;

  return jsonb_build_object(
    'success', true,
    'verified', coalesce(v_verified, false)
      and v_expires is not null
      and v_expires > now(),
    'expires_at', v_expires,
    'latest', case when v_latest.id is null then null else jsonb_build_object(
      'id', v_latest.id,
      'status', v_latest.status,
      'amount_paid', v_latest.amount_paid,
      'submitted_at', v_latest.submitted_at,
      'reviewed_at', v_latest.reviewed_at,
      'rejection_reason', v_latest.rejection_reason,
      'activated_at', v_latest.activated_at,
      'expires_at', v_latest.expires_at
    ) end,
    'history', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id,
        'status', a.status,
        'amount_paid', a.amount_paid,
        'submitted_at', a.submitted_at,
        'reviewed_at', a.reviewed_at,
        'rejection_reason', a.rejection_reason,
        'activated_at', a.activated_at,
        'expires_at', a.expires_at
      ) order by a.submitted_at desc), '[]'::jsonb)
      from public.verification_applications a
      where a.user_id = auth.uid()
    )
  );
end;
$$;

revoke all on function public.my_verification_status() from public, anon;
grant execute on function public.my_verification_status() to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- V7. Admin approval / rejection. SERVICE ROLE ONLY — the Next.js admin routes
--     verify the human (session + allowlisted email + PIN) and then call these
--     with the service key, passing the admin's real user id for the audit
--     trail. There is no client-reachable path to either function.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'approve_verification_application'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.approve_verification_application(
  application_id uuid,
  admin_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_app public.verification_applications%rowtype;
  v_activated_at timestamptz := now();
  v_expires_at timestamptz := now() + interval '7 days';
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if application_id is null or admin_id is null then
    return jsonb_build_object('success', false, 'error', 'invalid_arguments');
  end if;

  select * into v_app
  from public.verification_applications a
  where a.id = application_id
  for update;

  if v_app.id is null then
    return jsonb_build_object('success', false, 'error', 'not_found');
  end if;
  if v_app.status <> 'pending' then
    return jsonb_build_object('success', false, 'error', 'not_pending',
                              'current_status', v_app.status);
  end if;

  -- Lock the profile row too, so approval and the expiration sweep cannot
  -- interleave into a half-written badge.
  perform 1 from public.profiles where id = v_app.user_id for update;

  update public.verification_applications
     set status = 'approved',
         reviewed_at = now(),
         reviewed_by = admin_id,
         activated_at = v_activated_at,
         expires_at = v_expires_at
   where id = application_id and status = 'pending';

  if not found then
    return jsonb_build_object('success', false, 'error', 'not_pending');
  end if;

  -- The ONLY writer of these two columns besides the expiration sweep.
  update public.profiles
     set is_verified = true,
         verification_expires_at = v_expires_at
   where id = v_app.user_id;

  insert into public.notifications (user_id, type, title, body, source_id)
  values (
    v_app.user_id,
    'verification',
    'Verification approved 🎉',
    '🎉 Your Whisper verification application has been approved! Your verified badge is now active for 7 days.',
    application_id
  )
  on conflict do nothing;

  insert into public.admin_audit_logs (admin_user_id, action, target_user_id, metadata)
  values (admin_id, 'verification.approve', v_app.user_id,
          jsonb_build_object('application_id', application_id,
                             'expires_at', v_expires_at));

  return jsonb_build_object(
    'success', true,
    'application_id', application_id,
    'user_id', v_app.user_id,
    'activated_at', v_activated_at,
    'expires_at', v_expires_at
  );
end;
$$;

revoke all on function public.approve_verification_application(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.approve_verification_application(uuid, uuid)
  to service_role;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'reject_verification_application'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.reject_verification_application(
  application_id uuid,
  admin_id uuid,
  reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_app public.verification_applications%rowtype;
  v_reason text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if application_id is null or admin_id is null then
    return jsonb_build_object('success', false, 'error', 'invalid_arguments');
  end if;

  -- Server-side sanitization of the moderator's text: markup stripped,
  -- whitespace collapsed, hard-capped at 200 characters.
  v_reason := nullif(btrim(regexp_replace(regexp_replace(coalesce(reason, ''),
    '<[^>]*>', '', 'g'), '\s+', ' ', 'g')), '');
  if v_reason is not null then
    v_reason := left(v_reason, 200);
  end if;

  select * into v_app
  from public.verification_applications a
  where a.id = application_id
  for update;

  if v_app.id is null then
    return jsonb_build_object('success', false, 'error', 'not_found');
  end if;
  if v_app.status <> 'pending' then
    return jsonb_build_object('success', false, 'error', 'not_pending',
                              'current_status', v_app.status);
  end if;

  update public.verification_applications
     set status = 'rejected',
         reviewed_at = now(),
         reviewed_by = admin_id,
         rejection_reason = v_reason
   where id = application_id and status = 'pending';

  if not found then
    return jsonb_build_object('success', false, 'error', 'not_pending');
  end if;

  insert into public.notifications (user_id, type, title, body, source_id)
  values (
    v_app.user_id,
    'verification',
    'Verification application update',
    'Your Whisper verification application was not approved.'
      || case when v_reason is not null
              then ' Reason: ' || v_reason
              else '' end,
    application_id
  )
  on conflict do nothing;

  insert into public.admin_audit_logs (admin_user_id, action, target_user_id, metadata)
  values (admin_id, 'verification.reject', v_app.user_id,
          jsonb_build_object('application_id', application_id,
                             'has_reason', v_reason is not null));

  return jsonb_build_object(
    'success', true,
    'application_id', application_id,
    'user_id', v_app.user_id
  );
end;
$$;

revoke all on function public.reject_verification_application(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.reject_verification_application(uuid, uuid, text)
  to service_role;


-- ---------------------------------------------------------------------------
-- V8. Automatic expiration. Called by /api/verification/expire (Vercel cron).
--     The UI never trusts the boolean anyway — every badge render re-checks
--     the timestamp — so a late cron run cannot keep a badge alive.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'expire_verifications'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.expire_verifications()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expired integer := 0;
  v_soon_notice integer := 0;
  v_rec record;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  -- 1. Expiring within 24h: one heads-up per application. The notifications
  --    dedup index (user_id, type, source_id) makes re-runs of the cron no-ops.
  for v_rec in
    select p.id as uid, a.id as app_id
    from public.profiles p
    join public.verification_applications a
      on a.user_id = p.id and a.status = 'approved'
    where p.is_verified
      and p.verification_expires_at > now()
      and p.verification_expires_at <= now() + interval '24 hours'
  loop
    insert into public.notifications (user_id, type, title, body, source_id)
    values (
      v_rec.uid,
      'verification',
      'Your verification expires soon',
      'Your Whisper verified badge expires within 24 hours. Apply again to stay verified.',
      v_rec.app_id
    )
    on conflict do nothing;
    if found then v_soon_notice := v_soon_notice + 1; end if;
  end loop;

  -- 2. Everything past its expiry: badge off, application marked expired,
  --    one notification per application (dedup index again).
  for v_rec in
    select p.id as uid, p.verification_expires_at as exp, a.id as app_id
    from public.profiles p
    left join public.verification_applications a
      on a.user_id = p.id and a.status = 'approved'
    where p.is_verified
      and p.verification_expires_at is not null
      and p.verification_expires_at <= now()
  loop
    update public.profiles
       set is_verified = false
     where id = v_rec.uid and is_verified;

    update public.verification_applications
       set status = 'expired'
     where user_id = v_rec.uid and status = 'approved';

    insert into public.notifications (user_id, type, title, body, source_id)
    values (
      v_rec.uid,
      'verification',
      'Verification expired',
      'Your Whisper verification has expired. Apply again to become verified.',
      v_rec.app_id
    )
    on conflict do nothing;

    v_expired := v_expired + 1;
  end loop;

  return jsonb_build_object('expired', v_expired, 'expiring_soon_notices', v_soon_notice);
end;
$$;

revoke all on function public.expire_verifications() from public, anon, authenticated;
grant execute on function public.expire_verifications() to service_role;


-- ---------------------------------------------------------------------------
-- V9. Admin queue reader. Service-role only, same model as admin_users_page.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_verification_queue'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_verification_queue(
  p_status text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid,
  user_id uuid,
  username text,
  display_name text,
  avatar_url text,
  status text,
  amount_paid integer,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid,
  reviewed_by_username text,
  rejection_reason text,
  activated_at timestamptz,
  expires_at timestamptz,
  coin_balance integer,
  verification_active boolean,
  verification_expires_at timestamptz,
  application_count bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select
    a.id,
    a.user_id,
    pr.username,
    pr.display_name,
    pr.avatar_url,
    a.status,
    a.amount_paid,
    a.submitted_at,
    a.reviewed_at,
    a.reviewed_by,
    rev.username,
    a.rejection_reason,
    a.activated_at,
    a.expires_at,
    coalesce(c.balance, 0),
    coalesce(pr.is_verified, false)
      and pr.verification_expires_at is not null
      and pr.verification_expires_at > now(),
    pr.verification_expires_at,
    count(*) over (partition by a.user_id)
  from public.verification_applications a
  join public.profiles pr on pr.id = a.user_id
  left join public.profiles rev on rev.id = a.reviewed_by
  left join public.coins c on c.user_id = a.user_id
  where p_status is null or a.status = p_status
  order by
    case when a.status = 'pending' then 0 else 1 end,
    a.submitted_at desc
  limit greatest(1, least(coalesce(p_limit, 50), 100))
  offset greatest(0, coalesce(p_offset, 0))
$$;

revoke all on function public.admin_verification_queue(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.admin_verification_queue(text, integer, integer)
  to service_role;


-- ---------------------------------------------------------------------------
-- V10. Server-side rate limiting for the two rate-limited actions ONLY:
--      friend requests and public-feed posting.
--
-- Deliberately a separate table from rate_limit_windows: that one is an
-- anti-abuse floor keyed by IP+route; this one is a per-USER product cooldown
-- with an explicit blocked_until, exactly the behaviour the UI counts down.
-- ---------------------------------------------------------------------------

create table if not exists public.rate_limits (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  action_key    text not null,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  window_start  timestamptz not null default now(),
  blocked_until timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (user_id, action_key)
);

comment on table public.rate_limits is
  'Per-user cooldown state for friend requests and public-feed posting. Server-written only; no identifiers beyond the account id, no IPs.';

alter table public.rate_limits enable row level security;
-- No policies: clients never read or write their own cooldown state (a
-- client that could reset it could simply never be limited).
revoke all on table public.rate_limits from public, anon, authenticated;
grant select, insert, update, delete on table public.rate_limits to service_role;

drop trigger if exists rate_limits_touch on public.rate_limits;
create trigger rate_limits_touch
  before update on public.rate_limits
  for each row execute function public.touch_updated_at();

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'consume_action_rate_limit'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.consume_action_rate_limit(
  p_user uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_max integer;
  v_window interval;
  v_cooldown interval := interval '2 minutes';
  v_row public.rate_limits%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_user is null then
    raise exception 'p_user required' using errcode = '22023';
  end if;

  -- The two actions the product rate-limits. Anything else is a programming
  -- error, not a silently-unlimited action.
  case p_action
    when 'friend_request' then v_max := 5;  v_window := interval '10 minutes';
    when 'feed_post'      then v_max := 6;  v_window := interval '10 minutes';
    else raise exception 'Unknown rate limit action' using errcode = '22023';
  end case;

  select * into v_row
  from public.rate_limits rl
  where rl.user_id = p_user and rl.action_key = p_action
  for update;

  if v_row.id is null then
    insert into public.rate_limits (user_id, action_key, attempt_count, window_start)
    values (p_user, p_action, 1, now());
    return jsonb_build_object('allowed', true, 'remaining', v_max - 1);
  end if;

  -- Active cooldown: the answer is "no" with the honest wait.
  if v_row.blocked_until is not null and v_row.blocked_until > now() then
    return jsonb_build_object(
      'allowed', false,
      'retry_after_seconds',
      greatest(1, ceil(extract(epoch from (v_row.blocked_until - now()))))::int
    );
  end if;

  -- Rolling window elapsed: start fresh.
  if v_row.window_start < now() - v_window then
    update public.rate_limits
       set attempt_count = 1, window_start = now(), blocked_until = null
     where id = v_row.id;
    return jsonb_build_object('allowed', true, 'remaining', v_max - 1);
  end if;

  -- Inside the window. One more attempt...
  if v_row.attempt_count + 1 > v_max then
    -- ...and that attempt was one too many: start the 2-minute cooldown.
    update public.rate_limits
       set attempt_count = 0,
           blocked_until = now() + v_cooldown
     where id = v_row.id;
    return jsonb_build_object('allowed', false, 'retry_after_seconds', 120);
  end if;

  update public.rate_limits
     set attempt_count = v_row.attempt_count + 1
   where id = v_row.id;

  return jsonb_build_object('allowed', true,
                            'remaining', v_max - (v_row.attempt_count + 1));
end;
$$;

revoke all on function public.consume_action_rate_limit(uuid, text)
  from public, anon, authenticated;
grant execute on function public.consume_action_rate_limit(uuid, text)
  to service_role;


-- ---------------------------------------------------------------------------
-- V11. Moderation tables.
-- ---------------------------------------------------------------------------

create table if not exists public.blocked_keywords (
  id         uuid primary key default gen_random_uuid(),
  keyword    text not null check (char_length(btrim(keyword)) between 1 and 100),
  category   text not null default 'abuse'
             check (category in ('slur', 'harassment', 'threat', 'sexual',
                                 'spam', 'abuse', 'evasion')),
  severity   text not null default 'block' check (severity in ('block', 'review')),
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (keyword)
);

comment on table public.blocked_keywords is
  'The server-side feed blocklist. Moderators manage it through the admin panel; ordinary users cannot see it at all (RLS on, zero policies).';

alter table public.blocked_keywords enable row level security;
revoke all on table public.blocked_keywords from public, anon, authenticated;
grant select, insert, update, delete on table public.blocked_keywords to service_role;

drop trigger if exists blocked_keywords_touch on public.blocked_keywords;
create trigger blocked_keywords_touch
  before update on public.blocked_keywords
  for each row execute function public.touch_updated_at();

-- Starter list. Deliberately ordinary-but-harmful terms; moderators extend it
-- from the panel (which is also where sensitive additions stay private — the
-- table itself is never client-readable).
insert into public.blocked_keywords (keyword, category, severity) values
  ('kill yourself', 'threat', 'block'),
  ('kys', 'threat', 'block'),
  ('i will find you', 'threat', 'block'),
  ('i know where you live', 'threat', 'block'),
  ('i will kill you', 'threat', 'block'),
  ('die in a fire', 'threat', 'block'),
  ('end your life', 'threat', 'block'),
  ('hang yourself', 'threat', 'block'),
  ('slut', 'harassment', 'block'),
  ('whore', 'harassment', 'block'),
  ('bitch', 'harassment', 'block'),
  ('retard', 'slur', 'block'),
  ('retarded', 'slur', 'block'),
  ('faggot', 'slur', 'block'),
  ('nigger', 'slur', 'block'),
  ('nigga', 'slur', 'block'),
  ('n1gger', 'evasion', 'block'),
  ('n1gga', 'evasion', 'block'),
  ('cunt', 'slur', 'block'),
  ('fuck you', 'harassment', 'block'),
  ('eat shit', 'harassment', 'block'),
  ('you are worthless', 'harassment', 'review'),
  ('nobody likes you', 'harassment', 'review'),
  ('porn', 'sexual', 'block'),
  ('xxx videos', 'sexual', 'block'),
  ('nudes for', 'sexual', 'block'),
  ('sexting', 'sexual', 'review'),
  ('onlyfans', 'spam', 'block'),
  ('dm me for', 'spam', 'block'),
  ('follow my instagram', 'spam', 'review'),
  ('double your money', 'spam', 'block'),
  ('crypto giveaway', 'spam', 'block'),
  ('free vbucks', 'spam', 'block'),
  ('earn money fast', 'spam', 'review'),
  ('click my link', 'spam', 'review'),
  ('whatsapp me', 'spam', 'review')
on conflict (keyword) do nothing;

create table if not exists public.moderation_events (
  id          uuid primary key default gen_random_uuid(),
  content_id  uuid,
  content_type text not null check (content_type in ('post', 'reply', 'comment', 'profile')),
  user_id     uuid references auth.users(id) on delete set null,
  action      text not null check (action in ('allowed', 'blocked', 'hidden', 'flagged', 'restored')),
  category    text,
  confidence  real,
  reason      text,
  created_at  timestamptz not null default now()
);

comment on table public.moderation_events is
  'Append-only moderation audit trail. Users never see it; they get one safe sentence instead. Moderators read it through the admin panel.';

create index if not exists moderation_events_created_at_idx
  on public.moderation_events (created_at desc);
create index if not exists moderation_events_content_idx
  on public.moderation_events (content_id);

alter table public.moderation_events enable row level security;
revoke all on table public.moderation_events from public, anon, authenticated;
grant select, insert on table public.moderation_events to service_role;


-- ---------------------------------------------------------------------------
-- V12. public_feed_posts: hidden flag, featured flag, the 600-character
--      ceiling, and feed readers that respect all of it.
-- ---------------------------------------------------------------------------

alter table public.public_feed_posts
  add column if not exists hidden boolean not null default false;

alter table public.public_feed_posts
  add column if not exists featured boolean not null default false;

comment on column public.public_feed_posts.hidden is
  'Moderation removal: hidden rows stay in the table (evidence) and vanish from every reader.';
comment on column public.public_feed_posts.featured is
  'Verified authors may flag one of their own posts for featured placement. Only the set_post_featured RPC writes it, and only while the author is verified.';

-- Body ceiling rises from 500 to 600 so VERIFIED authors can use their longer
-- limit; the route enforces who gets which limit (280 vs 600) server-side.
do $$
begin
  alter table public.public_feed_posts
    drop constraint if exists public_feed_posts_body_check;
exception when others then null;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'public_feed_posts_body_length'
  ) and not exists (
    select 1 from public.public_feed_posts
    where not (char_length(body) between 1 and 600)
  ) then
    alter table public.public_feed_posts
      add constraint public_feed_posts_body_length
      check (char_length(body) between 1 and 600);
  end if;
end $$;

-- The fallback (no-RPC) read path is a plain table select under RLS; hiding is
-- enforced there by the policy itself.
drop policy if exists "Anyone can view active feed posts" on public.public_feed_posts;
create policy "Anyone can view active feed posts"
  on public.public_feed_posts
  for select using (expires_at > now() and not hidden);

-- Verified-only featured flag, written under the database's own definition of
-- "verified right now". The client supplies the post id and nothing else.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_post_featured'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.set_post_featured(
  p_post_id uuid,
  p_featured boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return jsonb_build_object('success', false, 'error', 'unauthorized');
  end if;

  if not exists (
    select 1 from public.public_feed_posts
    where id = p_post_id and author_id = auth.uid()
  ) then
    return jsonb_build_object('success', false, 'error', 'not_found');
  end if;

  -- The server decides eligibility from the live verification state; a client
  -- claiming to be verified changes nothing here.
  if not public.user_is_verified(auth.uid()) then
    return jsonb_build_object('success', false, 'error', 'not_verified');
  end if;

  update public.public_feed_posts
     set featured = coalesce(p_featured, false)
   where id = p_post_id and author_id = auth.uid();

  return jsonb_build_object('success', true);
end;
$$;

revoke all on function public.set_post_featured(uuid, boolean) from public, anon;
grant execute on function public.set_post_featured(uuid, boolean)
  to authenticated, service_role;

-- Admin moderation actions: hide/restore and the audit entry in one atomic
-- step. Service-role only, like every other admin writer.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_set_post_hidden'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_set_post_hidden(
  p_post_id uuid,
  p_hidden boolean,
  p_admin_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  if not exists (select 1 from public.public_feed_posts where id = p_post_id) then
    return jsonb_build_object('success', false, 'error', 'not_found');
  end if;

  update public.public_feed_posts
     set hidden = coalesce(p_hidden, true)
   where id = p_post_id;

  insert into public.moderation_events
    (content_id, content_type, user_id, action, category, reason)
  select p_post_id,
         case when parent_post_id is null then 'post' else 'reply' end,
         author_id,
         case when coalesce(p_hidden, true) then 'hidden' else 'restored' end,
         'manual_review',
         left(coalesce(nullif(btrim(p_reason), ''), 'Moderator action'), 200)
  from public.public_feed_posts where id = p_post_id;

  insert into public.admin_audit_logs (admin_user_id, action, metadata)
  values (p_admin_id,
          case when coalesce(p_hidden, true) then 'moderation.hide_post'
               else 'moderation.restore_post' end,
          jsonb_build_object('post_id', p_post_id));

  return jsonb_build_object('success', true);
end;
$$;

revoke all on function public.admin_set_post_hidden(uuid, boolean, uuid, text)
  from public, anon, authenticated;
grant execute on function public.admin_set_post_hidden(uuid, boolean, uuid, text)
  to service_role;

-- The two feed readers, redefined from their 202609070001 bodies with exactly
-- three additions: hidden rows are excluded everywhere, and each returned post
-- carries `featured` and the live `author_verified` flag so the badge can only
-- ever render from server-computed state.
drop function if exists public.public_feed_thread(uuid);
create function public.public_feed_thread(p_post_id uuid)
returns table (
  id uuid,
  author_id uuid,
  body text,
  whisper_link text,
  created_at timestamptz,
  expires_at timestamptz,
  parent_post_id uuid,
  view_count integer,
  topic text,
  has_image boolean,
  image_preview text,
  poll_options text[],
  like_count integer,
  reply_count integer,
  poll_counts integer[],
  viewer_liked boolean,
  viewer_image_viewed boolean,
  viewer_vote integer,
  rank_score double precision,
  author_role text,
  featured boolean,
  author_verified boolean
)
language sql
stable
security definer
set search_path = public
as $$
with recursive
  hidden_authors as (
    select blocked_user_id as uid from public.blocked_users where user_id = auth.uid()
    union
    select user_id as uid from public.blocked_users where blocked_user_id = auth.uid()
  ),
  branch as (
    select p.*
    from public.public_feed_posts p
    where p.parent_post_id = p_post_id
      and p.expires_at > now()
      and not p.hidden
    union all
    select child.*
    from public.public_feed_posts child
    join branch b on child.parent_post_id = b.id
    where child.expires_at > now()
      and not child.hidden
  ),
  limited as (
    select b.*
    from branch b
    where not exists (select 1 from hidden_authors h where h.uid = b.author_id)
      and not exists (
        select 1 from public.public_feed_reports r
        where r.post_id = b.id and r.reporter_id = auth.uid()
      )
    order by b.created_at desc
    limit 200
  )
select
  b.id,
  b.author_id,
  b.body,
  b.whisper_link,
  b.created_at,
  b.expires_at,
  b.parent_post_id,
  b.view_count,
  b.topic,
  (b.image_path is not null) as has_image,
  b.image_preview,
  b.poll_options,
  (select count(*)::integer from public.public_feed_likes l where l.post_id = b.id) as like_count,
  (select count(*)::integer from public.public_feed_posts c
    where c.parent_post_id = b.id and c.expires_at > now() and not c.hidden) as reply_count,
  null::integer[] as poll_counts,
  exists (
    select 1 from public.public_feed_likes l
    where l.post_id = b.id and l.user_id = auth.uid()
  ) as viewer_liked,
  exists (
    select 1 from public.public_feed_post_image_views iv
    where iv.post_id = b.id and iv.viewer_id = auth.uid()
  ) as viewer_image_viewed,
  null::integer as viewer_vote,
  extract(epoch from b.created_at)::double precision as rank_score,
  b.author_role,
  b.featured,
  exists (
    select 1 from public.profiles pr
    where pr.id = b.author_id
      and pr.is_verified
      and pr.verification_expires_at is not null
      and pr.verification_expires_at > now()
  ) as author_verified
from limited b
order by b.created_at asc;
$$;

revoke all on function public.public_feed_thread(uuid) from public;
grant execute on function public.public_feed_thread(uuid) to authenticated;

drop function if exists public.public_feed_page(text, text, text, integer, integer);
create function public.public_feed_page(
  p_sort text default 'new',
  p_topic text default null,
  p_search text default null,
  p_limit integer default 10,
  p_offset integer default 0
)
returns table (
  id uuid,
  author_id uuid,
  body text,
  whisper_link text,
  created_at timestamptz,
  expires_at timestamptz,
  parent_post_id uuid,
  view_count integer,
  topic text,
  has_image boolean,
  image_preview text,
  poll_options text[],
  like_count integer,
  reply_count integer,
  poll_counts integer[],
  viewer_liked boolean,
  viewer_image_viewed boolean,
  viewer_vote integer,
  rank_score double precision,
  author_role text,
  featured boolean,
  author_verified boolean
)
language sql
stable
security definer
set search_path = public
as $fn$
with recursive
  hidden_authors as (
    select blocked_user_id as uid from public.blocked_users where user_id = auth.uid()
    union
    select user_id as uid from public.blocked_users where blocked_user_id = auth.uid()
  ),
  candidates as (
    select p.*
    from public.public_feed_posts p
    where p.expires_at > now()
      and p.parent_post_id is null
      and not p.hidden
      and not exists (select 1 from hidden_authors h where h.uid = p.author_id)
      and not exists (
        select 1 from public.public_feed_reports r
        where r.post_id = p.id and r.reporter_id = auth.uid()
      )
      and (p_topic is null or p.topic = p_topic)
      and (
        p_search is null
        or btrim(p_search) = ''
        or p.body ilike '%' || btrim(p_search) || '%'
      )
  ),
  descendants as (
    select reply.id, reply.parent_post_id as root_id, reply.created_at
    from public.public_feed_posts reply
    join public.public_feed_posts parent on parent.id = reply.parent_post_id
    where reply.expires_at > now()
      and not reply.hidden
      and parent.parent_post_id is null
    union all
    select child.id, d.root_id, child.created_at
    from public.public_feed_posts child
    join descendants d on child.parent_post_id = d.id
    where child.expires_at > now()
      and not child.hidden
  ),
  thread_metrics as (
    select
      root_id,
      count(*)::integer as total,
      count(*) filter (where created_at > now() - interval '6 hours')::integer as recent
    from descendants
    group by root_id
  ),
  like_metrics as (
    select
      post_id,
      count(*)::integer as total,
      count(*) filter (where created_at > now() - interval '6 hours')::integer as recent
    from public.public_feed_likes
    group by post_id
  ),
  affinity as (
    select p.topic, count(*)::double precision as hits
    from public.public_feed_likes l
    join public.public_feed_posts p on p.id = l.post_id
    where l.user_id = auth.uid()
      and p.topic is not null
      and l.created_at > now() - interval '14 days'
    group by p.topic
  ),
  scored as (
    select
      c.*,
      coalesce(lm.total, 0)  as likes_total,
      coalesce(lm.recent, 0) as likes_recent,
      coalesce(tm.total, 0)  as replies_total,
      coalesce(tm.recent, 0) as replies_recent,
      greatest(
        extract(epoch from (now() - c.created_at))::double precision / 3600.0,
        0.25
      ) as age_hours,
      coalesce(a.hits, 0) as affinity_hits,
      exists (
        select 1 from public.public_feed_post_views v
        where v.post_id = c.id and v.viewer_id = auth.uid()
      ) as already_seen
    from candidates c
    left join like_metrics   lm on lm.post_id = c.id
    left join thread_metrics tm on tm.root_id = c.id
    left join affinity        a on a.topic   = c.topic
  ),
  ranked as (
    select
      s.*,
      (
        (s.likes_recent * 3.0 + s.replies_recent * 5.0)
        + (s.likes_total * 0.6 + s.replies_total * 1.0)
        + (s.view_count * 0.05)
        + 0.5
      )::double precision / power(s.age_hours + 2.0, 1.35) as heat
    from scored s
  )
select
  r.id,
  r.author_id,
  r.body,
  r.whisper_link,
  r.created_at,
  r.expires_at,
  r.parent_post_id,
  r.view_count,
  r.topic,
  (r.image_path is not null) as has_image,
  r.image_preview,
  r.poll_options,
  r.likes_total   as like_count,
  r.replies_total as reply_count,
  pc.counts       as poll_counts,
  exists (
    select 1 from public.public_feed_likes l
    where l.post_id = r.id and l.user_id = auth.uid()
  ) as viewer_liked,
  exists (
    select 1 from public.public_feed_post_image_views iv
    where iv.post_id = r.id and iv.viewer_id = auth.uid()
  ) as viewer_image_viewed,
  (
    select v.option_index::integer
    from public.public_feed_poll_votes v
    where v.post_id = r.id and v.user_id = auth.uid()
  ) as viewer_vote,
  case lower(coalesce(p_sort, 'new'))
    when 'trending'  then r.heat
    when 'discussed' then
      (r.replies_total * 1000.0)
      + (r.replies_recent * 50.0)
      + (extract(epoch from r.created_at)::double precision / 1.0e12)
    when 'for_you' then
      r.heat
      * (1.0 + least(0.8, r.affinity_hits * 0.2))
      * (case when r.already_seen then 0.35 else 1.0 end)
    else extract(epoch from r.created_at)::double precision
  end as rank_score,
  r.author_role,
  r.featured,
  exists (
    select 1 from public.profiles pr
    where pr.id = r.author_id
      and pr.is_verified
      and pr.verification_expires_at is not null
      and pr.verification_expires_at > now()
  ) as author_verified
from ranked r
left join lateral (
  select array_agg(tally order by idx) as counts
  from (
    select
      g.idx,
      count(v.user_id)::integer as tally
    from generate_subscripts(r.poll_options, 1) as g(idx)
    left join public.public_feed_poll_votes v
      on v.post_id = r.id
     and v.option_index = g.idx - 1
    group by g.idx
  ) tallies
) pc on true
order by rank_score desc, r.created_at desc
limit greatest(1, least(coalesce(p_limit, 10), 50))
offset greatest(0, least(coalesce(p_offset, 0), 2000));
$fn$;

revoke all on function public.public_feed_page(text, text, text, integer, integer) from public;
grant execute on function public.public_feed_page(text, text, text, integer, integer) to authenticated;

create index if not exists public_feed_posts_visible_idx
  on public.public_feed_posts (expires_at, created_at desc)
  where hidden = false;


-- ---------------------------------------------------------------------------
-- V13. Friend requests: server-side acceptance + batched friendship states.
--      (Sending moves to /api/friends/request so the cooldown applies; the
--      existing send_friend_request RPC remains the insertion gate.)
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'accept_friend_request'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.accept_friend_request(request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.friend_requests%rowtype;
begin
  if auth.uid() is null then
    return jsonb_build_object('success', false, 'error', 'unauthorized');
  end if;

  select * into v_request
  from public.friend_requests fr
  where fr.id = request_id
  for update;

  if v_request.id is null then
    return jsonb_build_object('success', false, 'error', 'not_found');
  end if;
  -- The RECIPIENT accepts. The sender accepting their own request is exactly
  -- the privilege escalation this RPC exists to prevent.
  if v_request.receiver_id <> auth.uid() then
    return jsonb_build_object('success', false, 'error', 'forbidden');
  end if;
  if v_request.status <> 'pending' then
    return jsonb_build_object('success', false, 'error', 'not_pending');
  end if;

  update public.friend_requests
     set status = 'accepted', updated_at = now()
   where id = request_id and status = 'pending';

  if not found then
    return jsonb_build_object('success', false, 'error', 'not_pending');
  end if;

  -- Both directions, so each Friends tab lists the pair (existing convention).
  insert into public.friends (user_id, friend_id, source)
  values (v_request.receiver_id, v_request.sender_id, 'request')
  on conflict (user_id, friend_id) do nothing;

  insert into public.friends (user_id, friend_id, source)
  values (v_request.sender_id, v_request.receiver_id, 'request')
  on conflict (user_id, friend_id) do nothing;

  return jsonb_build_object('success', true,
                            'sender_id', v_request.sender_id,
                            'receiver_id', v_request.receiver_id);
end;
$$;

revoke all on function public.accept_friend_request(uuid) from public, anon;
grant execute on function public.accept_friend_request(uuid) to authenticated, service_role;

-- One round trip for the feed's friend buttons: for each listed author, what
-- is THIS viewer's relationship? Computed server-side; the client never tells
-- the server what state to show.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'friend_states_for'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.friend_states_for(target_ids uuid[])
returns table (user_id uuid, state text)
language sql
stable
security definer
set search_path = public
as $$
  with targets as (
    select distinct x as uid
    from unnest(target_ids) x
    limit 100
  )
  select
    t.uid,
    case
      when exists (
        select 1 from public.friends f
        where (f.user_id = auth.uid() and f.friend_id = t.uid)
           or (f.user_id = t.uid and f.friend_id = auth.uid())
      ) then 'friends'
      when exists (
        select 1 from public.friend_requests fr
        where fr.sender_id = auth.uid() and fr.receiver_id = t.uid
          and fr.status = 'pending'
      ) then 'outgoing'
      when exists (
        select 1 from public.friend_requests fr
        where fr.sender_id = t.uid and fr.receiver_id = auth.uid()
          and fr.status = 'pending'
      ) then 'incoming'
      else 'none'
    end
  from targets t
  where t.uid is not null and t.uid <> auth.uid()
$$;

revoke all on function public.friend_states_for(uuid[]) from public, anon;
grant execute on function public.friend_states_for(uuid[]) to authenticated, service_role;

commit;
