-- Official Whisper announcements belong to the feed, not to anybody's profile.
--
-- The profile grid (`profile_posts_for`) is the author's public profile: the
-- whispers, replies and media *they* wrote as themselves. Rows published under
-- the official creator identity (`author_role = 'whisper_creator'`, rendered
-- everywhere as "Whisper · Official") are platform announcements — showing
-- them on an author's public profile misattributes the platform's voice to a
-- person, on web and on native alike (both read through this one function or
-- its client-side twin).
--
-- The predicate lives here, server-side, so every reader inherits it without
-- a client copy of the rule drifting out of step.

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'profile_posts_for'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.profile_posts_for(
  p_author uuid,
  p_tab text default 'whispers',
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (
  id uuid,
  body text,
  created_at timestamptz,
  view_count integer,
  parent_post_id uuid,
  has_image boolean
)
language sql
security definer
set search_path = public
stable
as $$
  select
    p.id,
    p.body,
    p.created_at,
    coalesce(p.view_count, 0) as view_count,
    p.parent_post_id,
    (p.image_path is not null) as has_image
  from public.public_feed_posts p
  where p.author_id = p_author
    and p.expires_at > now()
    and p.author_role <> 'whisper_creator'
    and case
          when p_tab = 'replies' then p.parent_post_id is not null
          when p_tab = 'media'   then p.image_path is not null
          else p.parent_post_id is null
        end
  order by p.created_at desc
  limit greatest(1, least(48, coalesce(p_limit, 24)))
  offset greatest(0, coalesce(p_offset, 0));
$$;

revoke execute on function public.profile_posts_for(uuid, text, integer, integer) from public;
grant execute on function public.profile_posts_for(uuid, text, integer, integer) to anon, authenticated;
