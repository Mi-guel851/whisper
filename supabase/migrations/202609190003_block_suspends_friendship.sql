-- ===========================================================================
-- Blocking SUSPENDS a friendship instead of destroying it.
--
-- WHAT CHANGED, AND WHY
--
-- 202609120002 made `block_user` delete the friendship rows and the pending
-- friend requests between the pair, because a block that only inserted a row
-- was a block in name only. That was correct about the enforcement and wrong
-- about the price: unblocking left two people who had been friends staring at
-- strangers, and the only door back was a fresh request — so a block meant to
-- stop someone for a bad week silently ended the relationship for good.
--
-- The product decision now: a block is a pause, not an ending.
--
--   * `friends` rows are LEFT IN PLACE. Nothing to restore on unblock — the
--     friendship is simply live again the moment the block row goes away.
--   * `friend_requests` rows are LEFT IN PLACE too, but frozen: this migration
--     teaches `accept_friend_request` to refuse while a block exists in either
--     direction, so a pending request cannot be accepted mid-block and comes
--     back to life, still pending, on unblock.
--   * Everything that actually stops contact stays enforced in the database,
--     exactly as before: the `whisper_block_guard` trigger on `messages`
--     (202609120002) refuses new rows for a blocked pair in either direction,
--     and `start_call_log` (202609120001) refuses to ring a blocked peer.
--     Neither of those ever depended on the friendship rows being deleted —
--     they check `blocked_users` directly — which is what makes the pause
--     safe to introduce.
--
-- WHAT THE UI DOES WITH THIS
--
--   * Blocked people disappear from the Friends roster (the hub filters them
--     out client-side) and live in /blocklist, which is the honest home for a
--     paused relationship and the one place with an Unblock button.
--   * Their profile shows a Blocked state instead of the whisper and friend
--     actions; chat's composer and the call button are gated while blocked.
--
-- Re-runnable. Nothing is dropped or rewritten destructively.
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- block_user — the pause.
--
-- Same writer, same idempotence, same self-only discipline as before. The
-- deletes of `friends` and `friend_requests` are gone; in their place the
-- payload reports how many rows the block is suspending, so a client can say
-- "your friendship is paused" without a second round trip.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'block_user'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.block_user(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_already boolean := false;
  v_friendships integer := 0;
  v_requests integer := 0;
  v_rings integer := 0;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if p_user_id is null then
    raise exception 'A user is required' using errcode = '22023';
  end if;
  if p_user_id = v_me then
    raise exception 'You cannot block yourself.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'User not found' using errcode = 'P0002';
  end if;

  select exists (
    select 1 from public.blocked_users b
    where b.user_id = v_me and b.blocked_user_id = p_user_id
  ) into v_already;

  insert into public.blocked_users (user_id, blocked_user_id)
  values (v_me, p_user_id)
  on conflict (user_id, blocked_user_id) do nothing;

  /* Counted, not deleted: these rows are the friendship the block pauses and
     that unblocking hands back. Both directions, because a friendship is two
     rows in this schema and a half-counted pause would lie about the state. */
  select count(*)::integer into v_friendships
    from public.friends f
   where (f.user_id = v_me and f.friend_id = p_user_id)
      or (f.user_id = p_user_id and f.friend_id = v_me);

  select count(*)::integer into v_requests
    from public.friend_requests r
   where r.status = 'pending'
     and ((r.sender_id = v_me and r.receiver_id = p_user_id)
       or (r.sender_id = p_user_id and r.receiver_id = v_me));

  /* Ringing only, as before: if they are ringing you right now the block
     answers for you. A LIVE call is deliberately left alone — ending
     someone's audio mid-sentence is not a side effect a menu item has. */
  update public.call_logs cl
     set status = 'canceled',
         ended_at = coalesce(cl.ended_at, now())
   where cl.status = 'ringing'
     and ((cl.caller_id = v_me and cl.callee_id = p_user_id)
       or (cl.caller_id = p_user_id and cl.callee_id = v_me));
  get diagnostics v_rings = row_count;

  return jsonb_build_object(
    'status', case when v_already then 'already_blocked' else 'blocked' end,
    'user_id', p_user_id,
    'suspended_friendships', v_friendships,
    'suspended_requests', v_requests,
    'canceled_rings', v_rings
  );
end;
$$;

revoke all on function public.block_user(uuid) from public, anon;
grant execute on function public.block_user(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- unblock_user — the resume.
--
-- Still only the block row goes away (only the blocker may remove their own
-- block), but the payload now answers the question the UI has to ask next:
-- is the friendship back? `friendship_restored` is true when friends rows
-- exist for the pair again — which, with the pause semantics, is immediately
-- — and `pending_request` reports a frozen request that is actionable again.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'unblock_user'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.unblock_user(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_removed integer := 0;
  v_friends boolean := false;
  v_pending boolean := false;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if p_user_id is null then
    raise exception 'A user is required' using errcode = '22023';
  end if;

  delete from public.blocked_users b
   where b.user_id = v_me and b.blocked_user_id = p_user_id;
  get diagnostics v_removed = row_count;

  select exists (
    select 1 from public.friends f
    where (f.user_id = v_me and f.friend_id = p_user_id)
       or (f.user_id = p_user_id and f.friend_id = v_me)
  ) into v_friends;

  select exists (
    select 1 from public.friend_requests r
    where r.status = 'pending'
      and ((r.sender_id = v_me and r.receiver_id = p_user_id)
        or (r.sender_id = p_user_id and r.receiver_id = v_me))
  ) into v_pending;

  return jsonb_build_object(
    'status', case when v_removed > 0 then 'unblocked' else 'not_blocked' end,
    'user_id', p_user_id,
    'friendship_restored', v_friends,
    'pending_request', v_pending
  );
end;
$$;

revoke all on function public.unblock_user(uuid) from public, anon;
grant execute on function public.unblock_user(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- accept_friend_request — refuse while a block freezes the pair.
--
-- With pending requests surviving a block, accepting one mid-block is the one
-- hole left in the pause: it would re-create friendship rows for a pair the
-- database is refusing to let message or call each other. The sender-side
-- guard already exists in `send_friend_request` (202607100001); this is its
-- mirror on the receiver side. Body is otherwise the 202609160001 version.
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

  -- A block freezes the pair in both directions: the person who placed it and
  -- the person who received it. Neither may turn a frozen request into a
  -- friendship until the block is lifted; the request stays pending and waits.
  if exists (
    select 1 from public.blocked_users b
    where (b.user_id = v_request.receiver_id and b.blocked_user_id = v_request.sender_id)
       or (b.user_id = v_request.sender_id and b.blocked_user_id = v_request.receiver_id)
  ) then
    return jsonb_build_object('success', false, 'error', 'blocked');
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

commit;

-- ===========================================================================
-- After applying
--
--   * block_user(uuid) no longer touches `friends` or `friend_requests`; the
--     payload carries suspended_friendships / suspended_requests counts.
--   * A blocked pair still cannot insert into `messages` (whisper_block_guard,
--     42501) and still cannot ring each other (start_call_log, 42501) — those
--     two guards read `blocked_users`, never `friends`.
--   * accept_friend_request on a frozen request returns
--     {"success": false, "error": "blocked"} and leaves the row pending.
--   * unblock_user(uuid) returns friendship_restored: true for a pair whose
--     friendship rows survived the block — i.e. immediately, with no request
--     needed — which is the whole point of this migration.
-- ===========================================================================
