-- =============================================================================
-- Friend counts for profile stats
-- =============================================================================
--
-- Whisper's relationship model is friends, not followers. The profile stats
-- row shows a Friends count for every profile the viewer opens — including
-- other users' profiles — but `friends` is self-only by RLS ("Users can view
-- own friendships"), which is the privacy the friend *list* deserves.
--
-- The *count* is a public profile stat, the same standing as a post count, so
-- it gets a definer RPC instead of loosening the table: one number out, no
-- rows, no ids, nothing a caller could paginate into a roster. Same shape as
-- `profile_posts_for` from the profile redesign migration.
-- =============================================================================

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'friend_count_for'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.friend_count_for(p_user uuid)
returns bigint
language sql
security definer
set search_path = public
stable
as $$
  select count(*)
  from public.friends
  where user_id = p_user;
$$;

revoke execute on function public.friend_count_for(uuid) from public;
grant execute on function public.friend_count_for(uuid) to anon, authenticated;

comment on function public.friend_count_for(uuid) is
  'Public friend count for a profile. A number only — the friends table itself stays self-only by RLS.';
