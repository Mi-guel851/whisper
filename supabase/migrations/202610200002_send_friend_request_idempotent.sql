-- ===========================================================================
-- 202610200002_send_friend_request_idempotent.sql
--
-- "Tapping add friend always says a request already exists, and the other
--  person never receives anything."
--
-- Two independent defects produced that:
--
--   1. The route turned EVERY unique violation into "A friend request already
--      exists between you two" — including the `notifications_user_type_source_uniq`
--      one raised by a notification trigger, which aborted the friend_requests
--      insert itself. Fixed in the route (and in 202610200001, which stops a
--      notification from ever aborting the write); this migration removes the
--      last path that can raise 23505 at all.
--
--   2. `send_friend_request` (202607100001) checks for an existing pending row
--      and returns it — but the check and the insert are not one atomic step.
--      Two taps, a double-submit, or two devices race between them, and the
--      loser hits `friend_requests_pending_unique` and aborts. The RPC's
--      contract is "make sure a pending request exists", so a race should
--      converge on the row the winner created, not fail.
--
-- This re-states the function with the same signature (`uuid`), the same
-- guardrails and the same error sentences — the insert simply becomes
-- `on conflict do nothing` followed by a re-read, so the only way out of the
-- unique index is the id of the request that is already there.
--
-- Also widened by one clause: the friendship check now looks in BOTH
-- directions, because the reverse row can exist alone on legacy data and a
-- request to an existing friend should say "Already friends", never ship.
-- ===========================================================================

begin;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'send_friend_request'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.send_friend_request(target_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  request_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if target_user_id = auth.uid() then
    raise exception 'Cannot add yourself';
  end if;

  if not exists (select 1 from public.profiles where id = target_user_id) then
    raise exception 'User not found';
  end if;

  /* Blocks are symmetric: either direction refuses. */
  if exists (
    select 1 from public.blocked_users
    where (user_id = auth.uid() and blocked_user_id = target_user_id)
       or (user_id = target_user_id and blocked_user_id = auth.uid())
  ) then
    raise exception 'Cannot send request';
  end if;

  /* Friendships are stored as two rows, but accept BOTH directions so legacy
     single-row data cannot produce a request to somebody already a friend. */
  if exists (
    select 1 from public.friends
    where (user_id = auth.uid() and friend_id = target_user_id)
       or (user_id = target_user_id and friend_id = auth.uid())
  ) then
    raise exception 'Already friends';
  end if;

  /* There is at most one pending row per pair (friend_requests_pending_unique),
     regardless of who asked first. Returning it is the idempotent answer. */
  select id into request_id
  from public.friend_requests
  where status = 'pending'
    and least(sender_id, receiver_id) = least(auth.uid(), target_user_id)
    and greatest(sender_id, receiver_id) = greatest(auth.uid(), target_user_id)
  limit 1;

  if request_id is not null then
    return request_id;
  end if;

  /* `on conflict do nothing` covers the race the pre-check above cannot: a
     concurrent caller commits the same pair between the SELECT and this INSERT.
     Without it that is a 23505 the caller has to interpret; with it, the row
     exists either way and the re-read below returns it. */
  insert into public.friend_requests (sender_id, receiver_id, status)
  values (auth.uid(), target_user_id, 'pending')
  on conflict do nothing
  returning id into request_id;

  if request_id is null then
    select id into request_id
    from public.friend_requests
    where status = 'pending'
      and least(sender_id, receiver_id) = least(auth.uid(), target_user_id)
      and greatest(sender_id, receiver_id) = greatest(auth.uid(), target_user_id)
    limit 1;
  end if;

  if request_id is null then
    /* Nothing was inserted and nothing is pending: the only way here is a
       concurrent decline/cancel, which is a real failure worth retrying. */
    raise exception 'Request not saved';
  end if;

  return request_id;
end;
$$;

comment on function public.send_friend_request(uuid) is
  'Idempotent: creates a pending friend request or returns the one that already exists. Never raises 23505.';

commit;
