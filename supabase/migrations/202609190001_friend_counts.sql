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
