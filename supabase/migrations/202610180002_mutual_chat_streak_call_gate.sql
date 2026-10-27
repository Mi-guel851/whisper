-- ===========================================================================
-- 202610180002_mutual_chat_streak_call_gate.sql
--
-- AUDIO AND VIDEO CALLS UNLOCK AFTER A 7-DAY MUTUAL CHATTING STREAK.
--
-- THE CANONICAL RULE (one definition, server-side, used by every client)
--
--   * The day boundary is the UTC calendar day of the server's clock:
--     ((created_at) AT TIME ZONE 'utc')::date. Participants may live in
--     different timezones, so any per-user boundary would let one side of the
--     conversation stretch a day the other side has already finished; UTC is
--     the one boundary neither participant can move, and it is applied by the
--     database, never negotiated by a client clock.
--   * A QUALIFYING MESSAGE is a row inserted into public.direct_messages and
--     committed: plain text, a photo, a voice note or a sticker/GIF all count,
--     because each of them is real participation. A send that fails, is
--     rejected by policy, or never commits fires no AFTER INSERT trigger and
--     therefore cannot count. Typing indicators, presence, reads and reactions
--     live in other tables and never count. Deleting a message later does not
--     un-count its day: the participation happened. The DAY of a message is
--     the UTC day the row was inserted on the server's clock — `created_at` is
--     a client-writable column, so the trigger stamps its own now() and a
--     backdated insert cannot manufacture streak days.
--   * A QUALIFYING (MUTUAL) DAY for a conversation is a UTC day on which BOTH
--     participants sent at least one qualifying message. A thousand messages
--     from one side alone never complete a day; the row only becomes mutual
--     when the other side answers on the same UTC day.
--   * THE STREAK is 7 CONSECUTIVE qualifying days. Gaps break a run, but runs
--     do not have to end anywhere in particular: any 7 consecutive mutual
--     days in the conversation's history satisfy the requirement.
--   * THE UNLOCK IS PERMANENT per conversation. Once 7 consecutive mutual
--     days exist, conversation_call_unlocks keeps a row forever: later
--     inactivity does not re-lock the feature, and the unlock stays attached
--     to this conversation and its actual participants. Blocking still stops
--     calls entirely (the existing start_call_log block check remains and
--     outranks the unlock), and a lost friendship keeps calls unavailable by
--     the existing friendship arm.
--
-- ENFORCEMENT
--
--   The gate lives in start_call_log (the only creator of call rows, used by
--   BOTH the web and the native app) and in end_call_log for the first
--     'answered' transition (a stray pre-gate 'ringing' row cannot be
--     answered into a live call). Realtime publication of the two new tables
--     lets both clients update the lock UI the moment a day completes,
--     without polling and without trusting a client-side computation.
--
-- Nothing here resets balances, streaks or call history. Re-runnable.
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. The day ledger
-- ---------------------------------------------------------------------------

create table if not exists public.conversation_chat_days (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  chat_day date not null,
  user_a_messaged boolean not null default false,
  user_b_messaged boolean not null default false,
  -- Maintained by the trigger; a day counts when both sides spoke.
  mutual boolean not null default false,
  primary key (conversation_id, chat_day),
  check (chat_day >= date '2024-01-01')
);

create index if not exists conversation_chat_days_mutual_idx
  on public.conversation_chat_days (conversation_id, chat_day) where mutual;

comment on table public.conversation_chat_days is
  'Per-UTC-day participation ledger behind the 7-day mutual chatting streak that gates calls. Server-maintained; no client writes.';

alter table public.conversation_chat_days enable row level security;

drop policy if exists "Conversation participants can read chat days" on public.conversation_chat_days;
create policy "Conversation participants can read chat days"
  on public.conversation_chat_days
  for select using (
    exists (
      select 1 from public.conversations c
      where c.id = conversation_chat_days.conversation_id
        and (c.user_a = auth.uid() or c.user_b = auth.uid())
    )
  );

/* No insert/update/delete policies and no grants: the ledger is written only
   by the trigger below and the backfill in this migration, inside the
   database. */
revoke insert, update, delete, truncate, references, trigger
  on public.conversation_chat_days from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The unlock. One row per conversation, written the moment the streak
--    completes, kept forever.
-- ---------------------------------------------------------------------------

create table if not exists public.conversation_call_unlocks (
  conversation_id uuid primary key references public.conversations(id) on delete cascade,
  unlocked_at timestamptz not null default now(),
  -- The day that completed the 7th consecutive qualifying day.
  completed_day date not null,
  created_at timestamptz not null default now()
);

alter table public.conversation_call_unlocks enable row level security;

drop policy if exists "Conversation participants can read call unlocks" on public.conversation_call_unlocks;
create policy "Conversation participants can read call unlocks"
  on public.conversation_call_unlocks
  for select using (
    exists (
      select 1 from public.conversations c
      where c.id = conversation_call_unlocks.conversation_id
        and (c.user_a = auth.uid() or c.user_b = auth.uid())
    )
  );

revoke insert, update, delete, truncate, references, trigger
  on public.conversation_call_unlocks from anon, authenticated;

create index if not exists conversation_call_unlocks_completed_idx
  on public.conversation_call_unlocks (unlocked_at desc);

-- ---------------------------------------------------------------------------
-- 3. The streak helpers (one definition of "run", used everywhere)
-- ---------------------------------------------------------------------------

-- Longest run of consecutive mutual days anywhere in the conversation.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'conversation_longest_mutual_run'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.conversation_longest_mutual_run(p_conversation_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  with mutual_days as (
    select chat_day,
           chat_day - (row_number() over (order by chat_day))::int as grp
      from public.conversation_chat_days
     where conversation_id = p_conversation_id and mutual
  ),
  runs as (
    select count(*)::int as run_length from mutual_days group by grp
  )
  select coalesce(max(run_length), 0) from runs;
$$;

revoke all on function public.conversation_longest_mutual_run(uuid) from public, anon;
grant execute on function public.conversation_longest_mutual_run(uuid) to authenticated, service_role;

-- The ACTIVE run: consecutive mutual days ending today, or ending yesterday
-- when today is not mutual yet (yesterday's run is still extendable today).
-- Zero when the conversation has no live run — the number the progress bar
-- renders, never a claim about the unlock itself.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'conversation_active_mutual_run'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.conversation_active_mutual_run(p_conversation_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_last date;
  v_run integer := 0;
begin
  select max(chat_day) into v_last
    from public.conversation_chat_days
   where conversation_id = p_conversation_id and mutual;

  if v_last is null or v_last < v_today - 1 then
    return 0; -- no live run: the last mutual day is too old to extend
  end if;

  select count(*)::int into v_run
    from generate_series(0, 6) g(i)
   where exists (
      select 1 from public.conversation_chat_days c
       where c.conversation_id = p_conversation_id
         and c.chat_day = v_last - g.i
         and c.mutual
   );

  return v_run;
end;
$$;

revoke all on function public.conversation_active_mutual_run(uuid) from public, anon;
grant execute on function public.conversation_active_mutual_run(uuid) to authenticated, service_role;

-- Whether calls are unlocked for this conversation. The unlock row is the
-- fast path; the recomputed history is the truth that makes a missing row
-- (a raced write, a partial backfill) unable to lock people out.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'conversation_calls_unlocked'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.conversation_calls_unlocked(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.conversation_call_unlocks where conversation_id = p_conversation_id
  )
  or public.conversation_longest_mutual_run(p_conversation_id) >= 7;
$$;

revoke all on function public.conversation_calls_unlocked(uuid) from public, anon;
grant execute on function public.conversation_calls_unlocked(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Recording a day when a message commits, and unlocking at 7
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'record_conversation_chat_day'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.record_conversation_chat_day()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_a uuid;
  v_user_b uuid;
  /* THE DAY IS THE SERVER'S, ALWAYS. `created_at` is a client-writable column
     (INSERT ... created_at) — trusting it would let anyone backdate seven days
     of "mutual chatting" in one transaction and unlock calls instantly. The
     trigger therefore stamps the UTC day of the INSERT ITSELF, which no client
     can influence. The one place history is read is the one-time backfill,
     which runs inside the database over rows that were genuinely committed. */
  v_day date := (now() at time zone 'utc')::date;
  v_was_mutual boolean := false;
  v_is_mutual boolean := false;
begin
  select c.user_a, c.user_b into v_user_a, v_user_b
    from public.conversations c where c.id = new.conversation_id;

  if v_user_a is null or v_user_b is null then
    return new; -- not a conversation row we know; nothing to record
  end if;

  insert into public.conversation_chat_days as d
    (conversation_id, chat_day, user_a_messaged, user_b_messaged, mutual)
  values (
    new.conversation_id,
    v_day,
    new.sender_id = v_user_a,
    new.sender_id = v_user_b,
    false
  )
  on conflict (conversation_id, chat_day) do update
    set user_a_messaged = d.user_a_messaged or (new.sender_id = v_user_a),
        user_b_messaged = d.user_b_messaged or (new.sender_id = v_user_b)
    -- mutual is recomputed by the statement below, not here, so an early
    -- conflict never marks a day mutual on one participant's word alone.
  returning d.mutual into v_was_mutual;

  update public.conversation_chat_days d
     set mutual = d.user_a_messaged and d.user_b_messaged
   where d.conversation_id = new.conversation_id
     and d.chat_day = v_day
  returning d.mutual into v_is_mutual;

  /* The day just became mutual: this is the only moment the streak can have
     grown. A run of 7 ending exactly at this day completes the unlock. */
  if v_is_mutual and not v_was_mutual then
    if (
      select count(*) from generate_series(0, 6) g(i)
      where exists (
        select 1 from public.conversation_chat_days c
         where c.conversation_id = new.conversation_id
           and c.chat_day = v_day - g.i
           and c.mutual
      )
    ) >= 7 then
      insert into public.conversation_call_unlocks (conversation_id, completed_day)
      values (new.conversation_id, v_day)
      on conflict (conversation_id) do nothing;
    end if;
  end if;

  return new;
exception when others then
  /* The ledger is bookkeeping for a feature gate, never a reason to lose a
     message: a failure here degrades to "this day was not recorded" and is
     loudly visible in the server log, exactly like the push triggers. */
  raise warning 'chat-day recording failed for conversation %: %', new.conversation_id, sqlerrm;
  return new;
end;
$$;

do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'direct_messages'
  ) then
    drop trigger if exists direct_message_chat_day_trigger on public.direct_messages;
    create trigger direct_message_chat_day_trigger
      after insert on public.direct_messages
      for each row execute function public.record_conversation_chat_day();
    raise notice 'chat-day trigger attached to public.direct_messages';
  else
    raise notice 'public.direct_messages not present; trigger skipped';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5. The eligibility RPC both clients read (progress + explanation)
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'conversation_call_eligibility'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.conversation_call_eligibility(p_conversation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_convo record;
  v_today date := (now() at time zone 'utc')::date;
  v_run integer;
  v_unlocked_at timestamptz;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  select * into v_convo from public.conversations
   where id = p_conversation_id and (user_a = v_me or user_b = v_me);

  if not found then
    raise exception 'Conversation not found' using errcode = 'P0002';
  end if;

  select public.conversation_active_mutual_run(p_conversation_id) into v_run;
  select unlocked_at into v_unlocked_at
    from public.conversation_call_unlocks where conversation_id = p_conversation_id;

  return jsonb_build_object(
    'conversation_id', p_conversation_id,
    'eligible', public.conversation_calls_unlocked(p_conversation_id),
    'required_days', 7,
    'current_run', v_run,
    'unlocked_at', v_unlocked_at,
    'mutual_today', exists (
      select 1 from public.conversation_chat_days c
       where c.conversation_id = p_conversation_id
         and c.chat_day = v_today and c.mutual
    ),
    -- The canonical boundary, stated so both clients can explain the rule
    -- with the same words instead of each inventing their own.
    'day_boundary', 'UTC'
  );
end;
$$;

revoke all on function public.conversation_call_eligibility(uuid) from public, anon;
grant execute on function public.conversation_call_eligibility(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Backfill: existing history keeps its credit. Conversations that already
--    have (or had) a 7-day mutual streak are unlocked on day one of this
--    migration; everything else starts at its true progress.
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'direct_messages'
  ) then
    raise notice 'public.direct_messages not present; backfill skipped';
    return;
  end if;

  -- One row per conversation/UTC day with each side's participation flag.
  insert into public.conversation_chat_days as d
    (conversation_id, chat_day, user_a_messaged, user_b_messaged, mutual)
  select
    m.conversation_id,
    m.chat_day,
    bool_or(m.sender_is_a),
    bool_or(m.sender_is_b),
    bool_or(m.sender_is_a) and bool_or(m.sender_is_b)
  from (
    select
      dm.conversation_id,
      ((dm.created_at) at time zone 'utc')::date as chat_day,
      dm.sender_id = c.user_a as sender_is_a,
      dm.sender_id = c.user_b as sender_is_b
    from public.direct_messages dm
    join public.conversations c on c.id = dm.conversation_id
  ) m
  group by m.conversation_id, m.chat_day
  on conflict (conversation_id, chat_day) do update
    set user_a_messaged = d.user_a_messaged or excluded.user_a_messaged,
        user_b_messaged = d.user_b_messaged or excluded.user_b_messaged,
        mutual = (d.user_a_messaged or excluded.user_a_messaged)
             and (d.user_b_messaged or excluded.user_b_messaged);

  -- Every conversation whose history contains 7 consecutive mutual days.
  with mutual_days as (
    select conversation_id, chat_day,
           chat_day - (row_number() over (partition by conversation_id order by chat_day))::int as grp
      from public.conversation_chat_days
     where mutual
  ),
  runs as (
    select conversation_id, grp, count(*)::int as run_length
      from mutual_days group by conversation_id, grp
  )
  insert into public.conversation_call_unlocks (conversation_id, completed_day)
  select r.conversation_id, min(d.chat_day) + 6
    from runs r
    join mutual_days d
      on d.conversation_id = r.conversation_id and d.grp = r.grp
   where r.run_length >= 7
   group by r.conversation_id
  on conflict (conversation_id) do nothing;

  raise notice 'chat-day backfill complete';
end $$;

-- ---------------------------------------------------------------------------
-- 7. THE GATE, in the only function that creates call rows.
--    Body is the exact 202610020002 definition (the latest, including the
--    busy-attempt log) with ONE addition between the ban check and the stale
--    sweeps: the streak check. Nothing else is touched, so every behaviour
--    this function had — the lazy sweeps, the busy verdict with its own
--    timeline row, the idempotent replay — is byte-for-byte what it was.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'start_call_log'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.start_call_log(
  p_call_id uuid,
  p_conversation_id uuid,
  p_force_clear_stale boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_convo record;
  v_peer uuid;
  v_log public.call_logs;
  v_ring_id uuid;
  v_busy_created boolean;
  -- Beyond this, an 'answered' row is an orphan, not a live call. Ten
  -- minutes is far longer than the ring + connect budget (60s + 25s) and
  -- far shorter than the four hours that used to make a killed device's
  -- owner unreachable. Live calls longer than this stay busy by the
  -- client's own busy signal, not by row age.
  v_live_window interval := interval '10 minutes';
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if p_call_id is null or p_conversation_id is null then
    raise exception 'call_id and conversation_id are required' using errcode = '22023';
  end if;

  select * into v_convo from public.conversations
  where id = p_conversation_id and (user_a = v_me or user_b = v_me);
  if not found then
    raise exception 'Conversation not found' using errcode = 'P0002';
  end if;

  v_peer := case when v_convo.user_a = v_me then v_convo.user_b else v_convo.user_a end;

  if not exists (
    select 1 from public.friends f
    where (f.user_id = v_me and f.friend_id = v_peer)
       or (f.user_id = v_peer and f.friend_id = v_me)
  ) then
    raise exception 'Calls are only available between accepted friends.' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.blocked_users b
    where (b.user_id = v_me and b.blocked_user_id = v_peer)
       or (b.user_id = v_peer and b.blocked_user_id = v_me)
  ) then
    raise exception 'Cannot start a call.' using errcode = '42501';
  end if;

  if public.user_is_banned(v_me) or public.user_is_banned(v_peer) then
    raise exception 'This account cannot place calls.' using errcode = 'WH001';
  end if;

  -- THE STREAK GATE. Checked on the server for every caller on every client:
  -- hiding a button in an app is a hint, this is the rule. WH100 is the
  -- contract both apps recognise, and the message is the wording they show,
  -- so a patched client cannot invent a different story about the refusal.
  if not public.conversation_calls_unlocked(p_conversation_id) then
    raise exception
      'Calls unlock after you both chat here for 7 days. Keep your mutual streak going.'
      using errcode = 'WH100';
  end if;

  -- Caller asked to clear stale rings before the busy check (a callee who
  -- tapped the notification and landed on the call screen must not read as
  -- busy to their own next attempt).
  if p_force_clear_stale then
    update public.call_logs cl
       set status = 'canceled',
           ended_at = coalesce(ended_at, now())
     where cl.status = 'ringing'
       and (cl.caller_id = v_me or cl.callee_id = v_me)
       and cl.started_at < now() - interval '30 seconds';
  end if;

  -- Lazy expiry, both parties, both non-terminal statuses. `ringing` past its
  -- window is a dead ring; `answered` past the live window is a call whose
  -- device died without ever reaching end_call_log.
  update public.call_logs cl
     set status = 'expired', ended_at = coalesce(ended_at, now()), missed = true
   where cl.status = 'ringing'
     and cl.started_at < now() - interval '60 seconds'
     and (cl.caller_id = v_me or cl.callee_id = v_me or cl.caller_id = v_peer or cl.callee_id = v_peer);

  update public.call_logs cl
     set status = 'failed', ended_at = coalesce(ended_at, now())
   where cl.status = 'answered'
     and cl.ended_at is null
     and cl.started_at < now() - v_live_window
     and (cl.caller_id = v_me or cl.callee_id = v_me or cl.caller_id = v_peer or cl.callee_id = v_peer);

  -- Busy is a live call, and only a live call.
  if exists (
    select 1 from public.call_logs cl
    where cl.status = 'answered'
      and (cl.caller_id = v_peer or cl.callee_id = v_peer)
      and cl.ended_at is null
      and cl.started_at > now() - v_live_window
  ) then
    -- A busy verdict is still an attempt worth showing in the chat history.
    -- It is terminal immediately (no ring row, no notification, no active-call
    -- lock) and is created atomically with the same server-side busy check.
    insert into public.call_logs (call_id, conversation_id, caller_id, callee_id, status, ended_at)
    values (p_call_id, p_conversation_id, v_me, v_peer, 'busy', now())
    on conflict (call_id) where call_id is not null do nothing;
    v_busy_created := found;

    select * into v_log from public.call_logs where call_id = p_call_id;
    if not found or v_log.caller_id <> v_me then
      raise exception 'Call not found' using errcode = 'P0002';
    end if;
    return jsonb_build_object(
      'status', v_log.status, 'id', v_log.id, 'call_id', v_log.call_id,
      'started_at', v_log.started_at, 'conversation_id', v_log.conversation_id,
      'replayed', not v_busy_created
    );
  end if;

  insert into public.call_logs (call_id, conversation_id, caller_id, callee_id, status)
  values (p_call_id, p_conversation_id, v_me, v_peer, 'ringing')
  on conflict (call_id) where call_id is not null do nothing;

  if not found then
    select * into v_log from public.call_logs where call_id = p_call_id;
    if not found or v_log.caller_id <> v_me then
      raise exception 'Call not found' using errcode = 'P0002';
    end if;
    return jsonb_build_object(
      'status', v_log.status, 'id', v_log.id, 'call_id', v_log.call_id,
      'started_at', v_log.started_at, 'conversation_id', v_log.conversation_id,
      'replayed', true
    );
  end if;

  select * into v_log from public.call_logs where call_id = p_call_id;

  insert into public.notifications (user_id, type, title, body, source_id, metadata)
  select
    v_peer,
    'call',
    'Incoming call 📞',
    'A friend is calling you on Whisper.',
    v_log.id,
    jsonb_build_object(
      'type', 'call',
      'call_id', v_log.call_id,
      'callId', v_log.call_id,
      'conversation_id', v_log.conversation_id,
      'conversationId', v_log.conversation_id,
      'caller_id', v_me,
      'route', '/chat/' || v_log.conversation_id
    )
  from public.profiles p
  where p.id = v_peer
    and p.notify_calls is distinct from false
  on conflict do nothing
  returning id into v_ring_id;

  return jsonb_build_object(
    'status', 'ringing', 'id', v_log.id, 'call_id', v_log.call_id,
    'started_at', v_log.started_at, 'conversation_id', v_log.conversation_id,
    'callee_id', v_peer,
    'alerted', v_ring_id is not null
  );
end;
$$;

revoke all on function public.start_call_log(uuid, uuid, boolean) from public, anon;
grant execute on function public.start_call_log(uuid, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. The gate on the answer path: the exact 202609120004 definition of
--    end_call_log with ONE addition — the first 'answered' transition on a
--    'ringing' row is refused when the conversation never earned its streak.
--    A stray pre-gate row (or one written by a patched client) can ring, but
--    it can never become a live call. Every other behaviour — the ignored
--    transition receipt, the ring-row retirement, the missed-call row, the
--    cancel packet — is unchanged.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'end_call_log'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.end_call_log(p_call_id uuid, p_outcome text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_log public.call_logs;
  v_next text;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if p_call_id is null or p_outcome is null then
    raise exception 'call_id and outcome are required' using errcode = '22023';
  end if;

  select * into v_log from public.call_logs
  where call_id = p_call_id and (caller_id = v_me or callee_id = v_me)
  for update;

  if not found then
    raise exception 'Call not found' using errcode = 'P0002';
  end if;

  v_next := case
    -- The caller ending a call nobody took. `failed` is legal from `ringing`
    -- too: the callee's `answered` write and the caller's give-up are a race,
    -- and the loser of it must still be able to close the row honestly.
    when v_me = v_log.caller_id and v_log.status = 'ringing'
         and p_outcome in ('canceled', 'missed', 'failed') then p_outcome
    -- A call that was picked up. Either participant may end it, as either a
    -- call that happened or a call that never connected.
    when v_log.status = 'answered'
         and p_outcome in ('completed', 'failed') then p_outcome
    -- The callee's own verdict on a ring.
    when v_me = v_log.callee_id and v_log.status = 'ringing'
         and p_outcome in ('answered', 'declined', 'busy', 'failed') then p_outcome
    else null
  end;

  if v_next is null then
    return jsonb_build_object('status', v_log.status, 'ignored', true,
                              'id', v_log.id, 'call_id', v_log.call_id);
  end if;

  /* THE GATE ON ANSWER: the first 'answered' is the moment a ring becomes a
     live call, and it is the callee's own action — so a row that was never
     legitimately created (pre-gate leftover, patched client) cannot be
     answered into a conversation either. Declining a stray ring stays legal:
     standing a ring down must never depend on the streak. */
  if v_next = 'answered' and v_log.status = 'ringing'
     and not public.conversation_calls_unlocked(v_log.conversation_id) then
    raise exception
      'Calls unlock after you both chat here for 7 days.'
      using errcode = 'WH100';
  end if;

  update public.call_logs
     set status = v_next,
         missed = (v_next in ('missed', 'expired')),
         answered_at = case when v_next = 'answered'
                            then coalesce(answered_at, now())
                            else answered_at end,
         ended_at = case when v_next = 'answered' then ended_at else now() end
   where id = v_log.id;

  -- The ring row retires on EVERY legal transition, not just the answer.
  -- It is what the open app renders the overlay from and what a cold start
  -- looks for (unread 'call' rows inside the window); a call that is over —
  -- answered elsewhere, declined, canceled by the caller, missed, failed,
  -- completed — must never ring again. user_id is the CALLEE, not v_me: the
  -- caller's own hang-up is the event that reads the CALLEE's row. The UPDATE
  -- rides the realtime publication, so the overlay stands down on the same
  -- event (cancelRing) and the cold-start query finds nothing.
  update public.notifications set is_read = true
   where source_id = v_log.id and type = 'call' and user_id = v_log.callee_id;

  if v_next in ('missed', 'expired') then
    -- The chat-visible "missed" for the callee. Title/body deliberately say
    -- nothing sensitive: no caller name, no balance, no message text.
    insert into public.notifications (user_id, type, title, body, source_id, metadata)
    select
      v_log.callee_id,
      'message',
      'Missed Voice Call 📞',
      'An anonymous friend called you while you were away.',
      v_log.id,
      jsonb_build_object(
        'conversation_id', v_log.conversation_id,
        'conversationId', v_log.conversation_id,
        'caller_id', v_log.caller_id,
        'call_id', v_log.call_id,
        'type', 'message',
        'route', '/chat/' || v_log.conversation_id
      )
    from public.profiles p
    where p.id = v_log.callee_id
      and p.push_notifications is distinct from false
      and p.notify_calls is distinct from false
    on conflict do nothing;
  end if;

  /* A call that never connected is NOT a missed call — both people were
     there, and one of them pressed a button. No missed-call row for it; the
     chat timeline carries the entry, and the device banner is retired by the
     cancel below like every other ending. */
  perform public.post_to_edge_function(
    'notify-on-notification',
    jsonb_build_object(
      'action', 'cancel',
      'user_id', v_log.callee_id,
      'call_id', v_log.call_id
    )
  );

  return jsonb_build_object('status', v_next, 'id', v_log.id, 'call_id', v_log.call_id);
end;
$$;

revoke all on function public.end_call_log(uuid, text) from public, anon;
grant execute on function public.end_call_log(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Realtime: both clients learn "the streak day completed" the moment it
--    happens, and the lock lifts without a restart or a manual refresh.
-- ---------------------------------------------------------------------------

do $$
begin
  alter publication supabase_realtime add table public.conversation_chat_days;
  raise notice 'conversation_chat_days added to supabase_realtime';
exception
  when duplicate_object then null;
  when undefined_object then
    raise notice 'supabase_realtime publication missing; realtime for chat days must be enabled in the dashboard';
end $$;

do $$
begin
  alter publication supabase_realtime add table public.conversation_call_unlocks;
  raise notice 'conversation_call_unlocks added to supabase_realtime';
exception
  when duplicate_object then null;
  when undefined_object then
    raise notice 'supabase_realtime publication missing; realtime for unlocks must be enabled in the dashboard';
end $$;

commit;
