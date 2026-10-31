-- ===========================================================================
-- 202610180003_notification_dispatch_idempotency.sql
--
-- (This file was originally numbered 202610180001. It was RENAMED to
--  202610180003 because the migrations folder shipped TWO files with the
--  version slot 202610180001: this one and
--  202610180001_free_tier_is_one_hundred_messages. `supabase db push`
--  records applied migrations BY VERSION, so whichever of the two was
--  pushed first owned the slot and the other was then treated as already
--  applied and SILENTLY SKIPPED on every later push. See
--  202610190001_repair_direct_message_send_policy.sql, which exists to undo
--  the damage that collision caused. The header line below carries the
--  CURRENT name; the number inside the original body text is historical.)
--
-- ONE NOTIFICATION, ONE PUSH, AND A RECORD OF WHAT HAPPENED TO IT.
--
-- THE DUPLICATE (root cause 1)
--
--   Two delivery paths have been attached to `public.notifications` at
--   different times, each one correct on its own:
--
--     * 202608190003 `deliver_notification_push_trigger` (pg_net post)
--     * 202609120001 dropped that trigger and moved delivery to a Dashboard
--       Database Webhook on INSERT -> notify-on-notification
--     * 202609190004 re-attached `notification_push_trigger` (same function,
--       new name) because the webhook had never actually been configured
--
--   On a project where the Dashboard webhook WAS created (202609120001 told
--   the operator to), every notification row now fires BOTH paths: two HTTP
--   calls to notify-on-notification, two FCM sends per device, two buzzes.
--   That is the reported "sometimes notifications fire twice" — it depends on
--   which paths a given project has attached, which is why it looked random.
--
--   Section 1 makes the trigger layout deterministic: exactly one push
--   trigger, by name, and a sweep that drops every other trigger calling
--   deliver_notification_push (including the webhook-era name).
--
-- THE DUPLICATE (root cause 2)
--
--   notify-on-notification had no memory: every invocation re-sent the push
--   unconditionally, so a replayed webhook, a re-attached trigger, or a manual
--   re-run of the function delivered the same row again. Section 2 gives the
--   dispatcher a claim: the first invocation to claim a notification owns it;
--   a concurrent or replayed invocation is told "already sent" and does
--   nothing. A claim that never completed (crashed isolate) becomes
--   re-claimable after a short window, because a lost push is worse than a
--   rare double send — and the window is longer than any legitimate retry
--   inside sendFcm, so a retry cannot double-send either.
--
-- THE MISSING (root cause 3)
--
--   "Saved" and "delivered" were indistinguishable: post_to_edge_function
--   warns into the server log when app.settings are unset and nothing else
--   records that a push never went out; an edge function 500 or an FCM
--   rejection was one console.log line on a rotating log. Section 3 writes a
--   delivery record per notification — claimed, sent/failed counts per
--   invocation, per-device outcomes with hashed tokens, never a message
--   body — so `select * from notification_push_dispatch` answers "why did
--   this person's phone stay silent" with facts.
--
-- Re-runnable. Nothing here drops data or changes any payload.
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Exactly one push trigger on public.notifications
-- ---------------------------------------------------------------------------

do $$
declare
  v_kept text := 'notification_push_trigger';
  v_found text[];
  victim record;
  v_dropped integer := 0;
begin
  if to_regprocedure('public.deliver_notification_push()') is null then
    raise notice 'deliver_notification_push() is missing — apply 202608190003 first; nothing to attach.';
    return;
  end if;

  -- Every non-internal trigger on public.notifications whose function is the
  -- push deliverer. A Dashboard webhook is NOT a trigger (it is a walreceiver
  -- event), so this sweep cannot remove it — the claim in section 2 is what
  -- makes a webhook and the trigger safe together.
  select array_agg(tg.tgname order by tg.tgname)
    into v_found
  from pg_trigger tg
  join pg_proc p on p.oid = tg.tgfoid
  join pg_namespace pn on pn.oid = p.pronamespace
  join pg_class cl on cl.oid = tg.tgrelid
  join pg_namespace cn on cn.oid = cl.relnamespace
  where not tg.tgisinternal
    and cn.nspname = 'public'
    and cl.relname = 'notifications'
    and pn.nspname = 'public'
    and p.proname = 'deliver_notification_push';

  if v_found is null then
    -- No trigger at all: attach the canonical one.
    execute format('create trigger %I after insert on public.notifications
      for each row execute function public.deliver_notification_push()', v_kept);
    raise notice 'attached % on public.notifications', v_kept;
    return;
  end if;

  if not (v_kept = any (v_found)) then
    -- Keep the first trigger that exists (stable, alphabetical) and drop the
    -- rest, so a project whose only trigger is the 202608190003 name keeps
    -- working rather than losing delivery because of a rename.
    v_kept := v_found[1];
  end if;

  for victim in
    select tg.tgname as trigger_name
    from pg_trigger tg
    join pg_proc p on p.oid = tg.tgfoid
    join pg_namespace pn on pn.oid = p.pronamespace
    join pg_class cl on cl.oid = tg.tgrelid
    join pg_namespace cn on cn.oid = cl.relnamespace
    where not tg.tgisinternal
      and cn.nspname = 'public'
      and cl.relname = 'notifications'
      and pn.nspname = 'public'
      and p.proname = 'deliver_notification_push'
      and tg.tgname <> v_kept
  loop
    execute format('drop trigger if exists %I on public.notifications', victim.trigger_name);
    v_dropped := v_dropped + 1;
    raise notice 'dropped duplicate push trigger "%"', victim.trigger_name;
  end loop;

  if v_dropped = 0 then
    raise notice 'exactly one push trigger (%) is attached', v_kept;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. The dispatch claim — idempotent delivery, whatever the path
-- ---------------------------------------------------------------------------

create table if not exists public.notification_push_dispatch (
  notification_id uuid primary key,
  -- claimed: an invocation owns this push and is working.
  -- sent:    completed, at least one device accepted (or there were none to
  --          send to / the recipient opted out — recorded honestly).
  -- failed:  completed with zero accepted sends and at least one rejection.
  status text not null default 'claimed'
    check (status in ('claimed', 'sent', 'failed')),
  claimed_at timestamptz not null default now(),
  completed_at timestamptz,
  attempts int not null default 1,
  last_sent int not null default 0,
  last_failed int not null default 0,
  last_pruned int not null default 0,
  route text,
  note text
);

create index if not exists notification_push_dispatch_status_idx
  on public.notification_push_dispatch (status, claimed_at);

alter table public.notification_push_dispatch enable row level security;

/* No client policies on purpose: this is server-side telemetry. BYPASSRLS is
   not a privilege, so the service role (the edge functions) is granted exactly
   what it needs, and every client role loses every privilege. */
revoke all on public.notification_push_dispatch from anon, authenticated;
grant select, insert, update on public.notification_push_dispatch to service_role;

-- A claim window: an isolate that died mid-send must not mute the alert
-- forever, and a retry that arrives inside the window must not double-send.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'claim_notification_push'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.claim_notification_push(p_notification_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stale_after interval := interval '2 minutes';
begin
  if p_notification_id is null then
    raise exception 'notification id required' using errcode = '22023';
  end if;

  insert into public.notification_push_dispatch (notification_id, status)
  values (p_notification_id, 'claimed')
  on conflict (notification_id) do nothing;

  if found then
    return true; -- first claimant
  end if;

  -- Someone has the claim. Re-claim only a claim that went stale without
  -- completing (a crashed or timed-out invocation). A completed row — sent or
  -- failed — is final: a replay of the same notification must not re-buzz.
  update public.notification_push_dispatch
     set status = 'claimed',
         claimed_at = now(),
         attempts = attempts + 1,
         note = 're-claimed: previous claim went stale'
   where notification_id = p_notification_id
     and status = 'claimed'
     and claimed_at < now() - v_stale_after;

  return found;
end;
$$;

revoke all on function public.claim_notification_push(uuid) from public, anon, authenticated;
grant execute on function public.claim_notification_push(uuid) to service_role;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'complete_notification_push'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.complete_notification_push(
  p_notification_id uuid,
  p_status text,
  p_sent int,
  p_failed int,
  p_pruned int,
  p_route text,
  p_note text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notification_push_dispatch (
    notification_id, status, completed_at, last_sent, last_failed, last_pruned, route, note
  )
  values (
    p_notification_id,
    case when p_status in ('sent', 'failed', 'claimed') then p_status else 'failed' end,
    now(),
    greatest(coalesce(p_sent, 0), 0),
    greatest(coalesce(p_failed, 0), 0),
    greatest(coalesce(p_pruned, 0), 0),
    left(p_route, 40),
    left(p_note, 300)
  )
  on conflict (notification_id) do update
    set status = excluded.status,
        completed_at = excluded.completed_at,
        last_sent = excluded.last_sent,
        last_failed = excluded.last_failed,
        last_pruned = excluded.last_pruned,
        route = excluded.route,
        note = excluded.note;
end;
$$;

revoke all on function public.complete_notification_push(uuid, text, int, int, int, text, text)
  from public, anon, authenticated;
grant execute on function public.complete_notification_push(uuid, text, int, int, int, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 3. Per-device delivery telemetry (hashed tokens, never message bodies)
-- ---------------------------------------------------------------------------

create table if not exists public.notification_push_targets (
  id bigint generated always as identity primary key,
  notification_id uuid not null,
  -- First 16 hex of sha256(fcm_token): enough to correlate deliveries to a
  -- device across rows, not enough to reconstruct a bearer credential.
  token_hint text not null,
  platform text,
  outcome text not null check (outcome in ('accepted', 'rejected', 'pruned', 'skipped')),
  detail text,
  at timestamptz not null default now()
);

create index if not exists notification_push_targets_notification_idx
  on public.notification_push_targets (notification_id, at desc);

alter table public.notification_push_targets enable row level security;
revoke all on public.notification_push_targets from anon, authenticated;
grant select, insert on public.notification_push_targets to service_role;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'record_notification_push_target'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.record_notification_push_target(
  p_notification_id uuid,
  p_token_hint text,
  p_platform text,
  p_outcome text,
  p_detail text
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.notification_push_targets (notification_id, token_hint, platform, outcome, detail)
  values (
    p_notification_id,
    left(p_token_hint, 32),
    left(p_platform, 16),
    case when p_outcome in ('accepted', 'rejected', 'pruned', 'skipped') then p_outcome else 'skipped' end,
    left(p_detail, 200)
  );
$$;

revoke all on function public.record_notification_push_target(uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.record_notification_push_target(uuid, text, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 4. The deliverer skips rows that already went out, so a replayed webhook, a
--    re-attached trigger or a manual re-run cannot post the same push twice.
--
--    The CLAIM itself stays in the edge function, on purpose. If the trigger
--    claimed, the edge function's own claim would be refused and the push
--    would never be sent by anyone: one owner per push, and the owner is the
--    sender. Two paths racing to POST are reconciled by the edge function —
--    the first to claim sends, the second returns "already sent" — while this
--    check removes the cheap, delayed case (a row marked sent long ago).
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'deliver_notification_push'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.deliver_notification_push()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.type = 'public_feed' then
    return new; -- delivered by the batched feed fan-out, as before
  end if;

  if exists (
      select 1 from public.profiles p
      where p.id = new.user_id and p.push_notifications is not distinct from false
    )
  then
    return new; -- the recipient's own switch: no push, row stays for the app
  end if;

  if exists (
      select 1 from public.notification_push_dispatch d
      where d.notification_id = new.id and d.status = 'sent'
    )
  then
    return new; -- already delivered by a previous invocation
  end if;

  perform public.post_to_edge_function(
    'notify-on-notification',
    jsonb_build_object('type', 'INSERT', 'table', 'notifications', 'record', to_jsonb(new))
  );

  return new;
end;
$$;

commit;
