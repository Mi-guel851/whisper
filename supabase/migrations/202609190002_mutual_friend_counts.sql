-- People You May Know: how many friends does the caller share with each
-- candidate?
--
-- The friends hub shows mutuals for discovered people, and Discover's
-- "People You May Know" rail wants the same number next to each face. The
-- count is impossible client-side under RLS — `friends` only exposes the
-- caller's own rows, so the candidate's roster cannot be read. This definer
-- function does the join server-side, for candidate ids the caller already
-- knows about (i.e. came from find_match_candidates or the profile table),
-- and returns nothing but (candidate, count) pairs — never a roster.
--
-- Friendship rows are written in BOTH directions by every path that creates
-- one (accept_friend_request, the connect RPC, the hub's legacy fallback),
-- so counting through one direction of each pair is complete.
--
-- Input order is preserved via generate_series, so the caller can zip the
-- result back onto its candidate list without a sort.

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'mutual_friend_counts'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.mutual_friend_counts(
  p_candidate_ids uuid[] default '{}'::uuid[]
)
returns table (
  candidate_id uuid,
  mutual_count integer
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict error
declare
  v_caller_id uuid := auth.uid();
begin
  if v_caller_id is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  return query
  with candidates as (
    select
      g.ord,
      (coalesce(p_candidate_ids, '{}'::uuid[]))[g.ord]::uuid as cid
    from generate_series(
      1,
      least(20, coalesce(array_length(coalesce(p_candidate_ids, '{}'::uuid[]), 1), 0))
    ) as g(ord)
  ),
  mutuals as (
    select
      c.ord,
      c.cid,
      count(distinct f_them.friend_id)::integer as n
    from candidates as c
    /* My friends… */
    left join public.friends as f_me
      on f_me.user_id = v_caller_id
    /* …that are also the candidate's friends. */
    left join public.friends as f_them
      on f_them.user_id = c.cid
     and f_them.friend_id = f_me.friend_id
    group by c.ord, c.cid
  )
  select
    m.cid::uuid as m_candidate_id,
    m.n::integer as m_mutual_count
  from mutuals as m
  where m.cid in (select profile_id from public.find_match_candidates(0))
  order by m.ord;
end;
$$;

revoke all on function public.mutual_friend_counts(uuid[]) from public;
revoke all on function public.mutual_friend_counts(uuid[]) from anon;
grant execute on function public.mutual_friend_counts(uuid[]) to authenticated;

comment on function public.mutual_friend_counts(uuid[]) is
  'People You May Know: count of shared friends between the caller and each candidate id, input order preserved.';
