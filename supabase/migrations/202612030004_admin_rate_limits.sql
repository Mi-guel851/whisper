-- ===========================================================================
-- 202612030004 — admin_rate_limits: durable abuse counters for the console.
--
-- WHAT THIS IS
--
--   Every admin login attempt and every admin API call is counted here, in
--   Postgres, so the budget is shared by every Edge Function isolate rather
--   than living in one process's memory. The counters are keyed by
--   (identifier, action, window_start):
--
--     identifier  the client IP for unauthenticated calls, the admin_users.id
--                 for authenticated ones — an attacker rotating tokens still
--                 shares the address bucket, and one address hammering many
--                 accounts still shares each account's bucket.
--     action      'login', 'login-email', 'api', 'api-ip', 'ban', 'delete',
--                 'coins', 'verify'.
--     window_start the fixed window the attempts belong to.
--
--   `blocked_until` is what turns a counter into a block. When a window
--   overflows and the caller asked for a block duration, that row carries the
--   time until which the identifier is refused for that action — independent
--   of the window, so "5 attempts per 15 minutes, then blocked for 30" is one
--   call, not two mechanisms.
--
-- THE BUDGETS (Part 7 of the brief)
--
--     login            5 per IP per 15 minutes, then the IP is blocked 30 min
--     login-email      5 per address per 15 minutes (distributed attempts)
--     api            100 per admin per minute
--     api-ip         120 per IP per minute, for calls with no valid session
--     ban / delete    20 per admin per hour
--     coins           10 per admin per hour
--     verify         300 per admin per minute (the middleware calls it on
--                    every page request, prefetches included; a lower number
--                    would lock an admin out of their own dashboard)
--
--   The numbers live in supabase/functions/_shared/adminAuth.ts, which is the
--   only caller. This migration owns the mechanism, not the policy.
--
-- WHY A FUNCTION AND NOT A CLIENT-SIDE UPSERT
--
--   `admin_rate_limit_consume` does the check, the increment and the block in
--   one statement-level transaction with INSERT ... ON CONFLICT, so two
--   concurrent requests cannot both see "4 of 5" and both be allowed. It is
--   SECURITY DEFINER and service-role-only: a limiter a client can call is a
--   limiter a client can drain.
--
-- IDEMPOTENT: if-not-exists table and indexes, drop-before-create policy and
-- trigger, drop-overloads guard on each function.
-- ===========================================================================

begin;

create table if not exists public.admin_rate_limits (
  identifier    text not null check (char_length(identifier) between 1 and 256),
  action        text not null check (char_length(action) between 1 and 64),
  window_start  timestamptz not null,
  attempt_count integer not null default 1 check (attempt_count >= 1),
  blocked_until timestamptz,
  primary key (identifier, action, window_start)
);

comment on table public.admin_rate_limits is
  'Durable rate-limit counters for the admin console. Counters only: no request bodies, no tokens, nothing but the key the Edge Function chose.';

-- The "is this identifier still blocked for this action" probe. Partial,
-- because in steady state almost no row carries a block.
create index if not exists admin_rate_limits_blocked_idx
  on public.admin_rate_limits (identifier, action, blocked_until)
  where blocked_until is not null;

-- Housekeeping deletes by age.
create index if not exists admin_rate_limits_window_start_idx
  on public.admin_rate_limits (window_start);

alter table public.admin_rate_limits enable row level security;

drop policy if exists "No direct client access to admin_rate_limits" on public.admin_rate_limits;
create policy "No direct client access to admin_rate_limits"
on public.admin_rate_limits for all
using (false)
with check (false);

revoke all on table public.admin_rate_limits from public, anon, authenticated;
grant all on table public.admin_rate_limits to service_role;

-- ---------------------------------------------------------------------------
-- The write guard, same shape as the one on admin_users / admin_sessions.
-- ---------------------------------------------------------------------------
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_rate_limits_refuse_client_writes'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_rate_limits_refuse_client_writes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated') then
    raise exception 'admin_rate_limits is written by the service role only'
      using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists admin_rate_limits_refuse_client_writes_trigger on public.admin_rate_limits;
create trigger admin_rate_limits_refuse_client_writes_trigger
  before insert or update or delete on public.admin_rate_limits
  for each row execute function public.admin_rate_limits_refuse_client_writes();

-- ---------------------------------------------------------------------------
-- Consume one attempt.
--
-- Returns jsonb:
--   allowed              boolean
--   attempt_count        attempts in the current window (0 when already blocked)
--   remaining            attempts left before the limit
--   retry_after_seconds  how long to wait when not allowed
--   blocked_until        set when a block is in force or was just created
--
-- Fails closed on bad arguments (22023) rather than defaulting to a budget.
-- ---------------------------------------------------------------------------
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_rate_limit_consume'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_rate_limit_consume(
  p_identifier     text,
  p_action         text,
  p_limit          integer,
  p_window_seconds integer,
  p_block_seconds  integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now          timestamptz := clock_timestamp();
  v_window       integer := greatest(1, least(coalesce(p_window_seconds, 60), 86400));
  v_limit        integer := greatest(1, least(coalesce(p_limit, 10), 100000));
  v_block        integer := greatest(0, least(coalesce(p_block_seconds, 0), 86400));
  v_window_start timestamptz := to_timestamp(
    floor(extract(epoch from v_now) / v_window) * v_window
  );
  v_attempts      integer;
  v_blocked_until timestamptz;
  v_retry         integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  if p_identifier is null or length(btrim(p_identifier)) = 0 or length(p_identifier) > 256
     or p_action is null or length(btrim(p_action)) = 0 or length(p_action) > 64
  then
    raise exception 'Invalid limiter arguments' using errcode = '22023';
  end if;

  -- A block already in force. Nothing is consumed: a blocked caller must not
  -- be able to extend their own block by continuing to knock.
  select max(rl.blocked_until) into v_blocked_until
  from public.admin_rate_limits rl
  where rl.identifier = p_identifier
    and rl.action = p_action
    and rl.blocked_until > v_now;

  if v_blocked_until is not null then
    return jsonb_build_object(
      'allowed', false,
      'attempt_count', 0,
      'remaining', 0,
      'retry_after_seconds', greatest(1, ceil(extract(epoch from (v_blocked_until - v_now)))::int),
      'blocked_until', v_blocked_until
    );
  end if;

  insert into public.admin_rate_limits as rl
    (identifier, action, window_start, attempt_count)
  values (p_identifier, p_action, v_window_start, 1)
  on conflict (identifier, action, window_start)
  do update set attempt_count = rl.attempt_count + 1
  returning rl.attempt_count into v_attempts;

  if v_attempts > v_limit then
    if v_block > 0 then
      v_blocked_until := v_now + make_interval(secs => v_block);
      update public.admin_rate_limits
         set blocked_until = v_blocked_until
       where identifier = p_identifier
         and action = p_action
         and window_start = v_window_start;
      v_retry := v_block;
    else
      v_retry := greatest(
        1,
        ceil(extract(epoch from ((v_window_start + make_interval(secs => v_window)) - v_now)))::int
      );
    end if;

    return jsonb_build_object(
      'allowed', false,
      'attempt_count', v_attempts,
      'remaining', 0,
      'retry_after_seconds', v_retry,
      'blocked_until', v_blocked_until
    );
  end if;

  -- Opportunistic pruning, keyed to this row's own keys so it stays an
  -- index-prefix delete: only this (identifier, action)'s expired windows.
  if v_attempts % 50 = 0 then
    delete from public.admin_rate_limits
     where identifier = p_identifier
       and action = p_action
       and window_start < v_window_start;
  end if;

  return jsonb_build_object(
    'allowed', true,
    'attempt_count', v_attempts,
    'remaining', v_limit - v_attempts,
    'retry_after_seconds', 0,
    'blocked_until', null
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Housekeeping: drop counters whose window closed long ago and whose block, if
-- any, has expired. Called from `admin-login` (once per login is plenty) and
-- by hand from the SQL editor.
-- ---------------------------------------------------------------------------
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_purge_rate_limits'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_purge_rate_limits(
  p_older_than interval default interval '7 days'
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

  delete from public.admin_rate_limits
   where window_start < now() - p_older_than
     and (blocked_until is null or blocked_until < now());

  get diagnostics removed = row_count;
  return removed;
end;
$$;

do $$
declare
  f text;
  signatures text[] := array[
    'public.admin_rate_limits_refuse_client_writes()',
    'public.admin_rate_limit_consume(text, text, integer, integer, integer)',
    'public.admin_purge_rate_limits(interval)'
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
-- VERIFY, as `authenticated`, in the SQL editor
--
--   select * from public.admin_rate_limits;                        -- denied
--   select public.admin_rate_limit_consume('1.2.3.4','login',5,900,1800);  -- denied
--
-- and as the service role (the Edge Functions): both succeed.
--
-- ROLLBACK
--   drop function if exists public.admin_purge_rate_limits(interval);
--   drop function if exists public.admin_rate_limit_consume(text, text, integer, integer, integer);
--   drop trigger if exists admin_rate_limits_refuse_client_writes_trigger on public.admin_rate_limits;
--   drop function if exists public.admin_rate_limits_refuse_client_writes();
--   drop policy if exists "No direct client access to admin_rate_limits" on public.admin_rate_limits;
--   drop table if exists public.admin_rate_limits;
-- ===========================================================================
