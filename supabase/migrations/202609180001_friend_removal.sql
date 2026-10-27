-- Removing a friend — one atomic, self-only operation.
--
-- WHY THIS EXISTS AT ALL
--
-- `public.friends` has a SELECT policy and nothing else, deliberately: no
-- client can insert, update or delete a friendship row directly, which is the
-- whole reason "friends" means something in this database. The consequence is
-- that Remove Friend had no server path — a browser-side
-- `delete().or('and(user_id.eq.me,...)')` matches zero rows under RLS and
-- comes back with NO error, so the UI could toast "Friend removed" over a row
-- that is still there on the next load. A silent lie is worse than a missing
-- feature, and this screen now offers removal in its Manage mode, so the
-- mutation needs a real path.
--
-- WHY BOTH ROWS, AND WHY ONE STATEMENT
--
-- The convention (202607100001, accept_friend_request) is two rows, one per
-- direction, so each side's Friends tab lists the pair. A removal that deletes
-- only the caller's row leaves the other person still listing a friendship the
-- caller has ended — the asymmetry is visible in chat headers and in the
-- other user's Friends tab. Both rows go, in a single statement, so that state
-- cannot exist even for a frame.
--
-- WHAT IS INTENTIONALLY LEFT ALONE
--
--   * The conversation. Chat history belongs to both people and stays put, the
--     way it does in every messaging app: the thread simply loses its
--     shortcut. Re-adding later resumes the same thread instead of a blank one.
--   * The friend request. A completed `accepted` request row is history and is
--     not rewritten (same rule as the notification purge in 202609100004).
--     What is cleared is any live `pending` request between the pair, because
--     after a removal the pair is back to strangers and a stale pending row
--     would block a fresh request through the unique index.
--   * Notifications. No removal alert is sent: this is a quiet action on the
--     removing side, and a "X removed you" push is a harassment vector.

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'remove_friend'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.remove_friend(friend_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_self uuid := auth.uid();
  v_removed integer := 0;
begin
  if v_self is null then
    return jsonb_build_object('success', false, 'error', 'unauthorized');
  end if;

  -- Self-removal would delete a person's whole roster pair with nobody. The
  -- argument is a target, never an actor: identity comes from the JWT alone.
  if friend_id is null or friend_id = v_self then
    return jsonb_build_object('success', false, 'error', 'invalid_target');
  end if;

  delete from public.friends f
   where (f.user_id = v_self and f.friend_id = friend_id)
      or (f.user_id = friend_id and f.friend_id = v_self);

  get diagnostics v_removed = row_count;

  if v_removed = 0 then
    -- Not an error worth alarming anyone about: the roster is already in the
    -- state the caller asked for. Reported distinctly so the client can
    -- refresh instead of claiming it just removed something.
    return jsonb_build_object('success', false, 'error', 'not_friends');
  end if;

  -- A live request between the pair is cleared in the same transaction, so
  -- neither side is left looking at a pending row for someone they no longer
  -- have. Only `pending` goes; accepted rows are history.
  delete from public.friend_requests fr
   where fr.status = 'pending'
     and (
       (fr.sender_id = v_self and fr.receiver_id = friend_id)
       or (fr.sender_id = friend_id and fr.receiver_id = v_self)
     );

  return jsonb_build_object('success', true, 'removed', v_removed);
end;
$$;

revoke all on function public.remove_friend(uuid) from public, anon;
grant execute on function public.remove_friend(uuid) to authenticated, service_role;

-- The block flow (block_user, 202609120002) already deletes friendships in
-- both directions as part of blocking. Keeping the two side by side here means
-- the pair of operations that end a connection both live in one place.
comment on function public.remove_friend(uuid) is
  'Ends a friendship in both directions for the caller. Self-only, idempotent, '
  'leaves conversations and history intact. Returns {success, error} JSON.';
