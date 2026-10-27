-- ===========================================================================
-- Fix TWO public-feed issues:
--   1. Blocked-keyword system must be fully case-insensitive and detect
--      keywords anywhere inside post content, enforced database-side.
--   2. Users must be able to delete their own public posts, even when
--      related rows (likes, views, reports, etc.) exist.
--
-- Additive only, safe to re-run.
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. DATABASE-SIDE BLOCKED-KEYWORD ENFORCEMENT (case-insensitive)
-- ---------------------------------------------------------------------------

-- Helper: does p_text contain any active blocked keyword, case-insensitively?
-- Uses lower() on both sides so "kill", "Kill", "KILL", "KiLL" all match.
-- Substring search (position) ensures detection ANYWHERE inside content,
-- not only when keyword == entire post.
-- Preserves existing keyword list — reads from public.blocked_keywords.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'contains_blocked_keyword'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.contains_blocked_keyword(p_text text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_text is null or btrim(p_text) = '' then
    return false;
  end if;

  -- Case-insensitive substring check against active keywords.
  -- lower() provides case folding; position() provides "anywhere" detection.
  -- This mirrors the server-side engine's normalization (toLowerCase) and
  -- substring fallback, ensuring users cannot bypass by changing capitalization
  -- or by embedding keyword inside a longer sentence.
  return exists (
    select 1
    from public.blocked_keywords bk
    where bk.active = true
      and char_length(btrim(bk.keyword)) between 1 and 100
      and position(lower(bk.keyword) in lower(p_text)) > 0
  );
end;
$$;

comment on function public.contains_blocked_keyword(text) is
  'Returns true if p_text contains any active blocked_keywords entry, case-insensitively, anywhere inside the text. Used by the feed moderation trigger.';

revoke all on function public.contains_blocked_keyword(text) from public, anon, authenticated;
grant execute on function public.contains_blocked_keyword(text) to service_role, authenticated;

-- Extended version that also checks poll options array.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'feed_post_contains_blocked_keyword'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.feed_post_contains_blocked_keyword(
  p_body text,
  p_poll_options text[]
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_opt text;
begin
  if public.contains_blocked_keyword(p_body) then
    return true;
  end if;

  if p_poll_options is not null then
    foreach v_opt in array p_poll_options loop
      if public.contains_blocked_keyword(v_opt) then
        return true;
      end if;
    end loop;
  end if;

  return false;
end;
$$;

revoke all on function public.feed_post_contains_blocked_keyword(text, text[]) from public, anon, authenticated;
grant execute on function public.feed_post_contains_blocked_keyword(text, text[]) to service_role, authenticated;

-- Trigger function: refuse insert/update if blocked keyword found.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'enforce_blocked_keywords'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.enforce_blocked_keywords()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Only check body and poll_options; other columns are not user content.
  if public.feed_post_contains_blocked_keyword(new.body, new.poll_options) then
    raise exception 'Your post was removed because it violates Whisper''s community guidelines.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_blocked_keywords() from public, anon, authenticated;

drop trigger if exists enforce_blocked_keywords_trigger on public.public_feed_posts;
create trigger enforce_blocked_keywords_trigger
  before insert or update on public.public_feed_posts
  for each row execute function public.enforce_blocked_keywords();

-- ---------------------------------------------------------------------------
-- 2. FIX USERS BEING UNABLE TO DELETE THEIR OWN PUBLIC POSTS
-- ---------------------------------------------------------------------------

-- Root cause: child tables (views, image_views, poll_votes, reports, saves,
-- reposts, likes) have RLS enabled but no delete policy allowing the post
-- owner to delete rows that belong to other users. When a user deletes their
-- own post, Postgres cascades to child rows; RLS on child tables blocks the
-- cascade because the deleter is not the child row owner. Similarly,
-- public_feed_posts self-reference (parent_post_id on delete cascade) blocks
-- when a root post has replies by other users — the child reply's delete
-- RLS (auth.uid() = author_id) denies the cascade.
--
-- Fix: add permissive delete policies to child tables that allow the parent
-- post owner to delete related rows, and add a secure definer function that
-- bypasses RLS for the whole thread deletion while preserving ownership check.
-- Also add a policy to public_feed_posts allowing ancestor owner to delete
-- descendants via cascade (root owner can delete thread).

-- Helper to check if current user owns the parent post of a given post_id
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'user_owns_feed_post_parent'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.user_owns_feed_post_parent(p_post_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.public_feed_posts p
    where p.id = p_post_id and p.author_id = auth.uid()
  )
$$;

revoke all on function public.user_owns_feed_post_parent(uuid) from public, anon;
grant execute on function public.user_owns_feed_post_parent(uuid) to authenticated, service_role;

-- Helper to check if current user owns any ancestor of a post (for threaded deletes)
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'user_owns_feed_post_ancestor'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.user_owns_feed_post_ancestor(p_post_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_current uuid := p_post_id;
  v_parent uuid;
  v_depth int := 0;
begin
  if auth.uid() is null then return false; end if;
  loop
    if v_depth > 20 then return false; end if; -- prevent infinite loop
    select parent_post_id into v_parent from public.public_feed_posts where id = v_current;
    if v_parent is null then return false; end if;
    if exists (select 1 from public.public_feed_posts where id = v_parent and author_id = auth.uid()) then
      return true;
    end if;
    v_current := v_parent;
    v_depth := v_depth + 1;
  end loop;
end;
$$;

revoke all on function public.user_owns_feed_post_ancestor(uuid) from public, anon;
grant execute on function public.user_owns_feed_post_ancestor(uuid) to authenticated, service_role;

-- 2a. Fix child tables: allow post owner to delete related rows

-- public_feed_likes: existing policy allows users to delete own likes.
-- Add policy allowing post owner to delete any likes on their post.
drop policy if exists "Post owners can delete likes on own posts" on public.public_feed_likes;
create policy "Post owners can delete likes on own posts" on public.public_feed_likes
  for delete using (
    exists (
      select 1 from public.public_feed_posts p
      where p.id = post_id and p.author_id = auth.uid()
    )
  );

-- public_feed_post_views: no delete policy before — add one for owner and viewer
drop policy if exists "Users can delete own feed views" on public.public_feed_post_views;
create policy "Users can delete own feed views" on public.public_feed_post_views
  for delete using (auth.uid() = viewer_id);

drop policy if exists "Post owners can delete views on own posts" on public.public_feed_post_views;
create policy "Post owners can delete views on own posts" on public.public_feed_post_views
  for delete using (
    exists (
      select 1 from public.public_feed_posts p
      where p.id = post_id and p.author_id = auth.uid()
    )
  );

-- public_feed_post_image_views
drop policy if exists "Users can delete own feed photo views" on public.public_feed_post_image_views;
create policy "Users can delete own feed photo views" on public.public_feed_post_image_views
  for delete using (auth.uid() = viewer_id);

drop policy if exists "Post owners can delete photo views on own posts" on public.public_feed_post_image_views;
create policy "Post owners can delete photo views on own posts" on public.public_feed_post_image_views
  for delete using (
    exists (
      select 1 from public.public_feed_posts p
      where p.id = post_id and p.author_id = auth.uid()
    )
  );

-- public_feed_poll_votes
drop policy if exists "Users can delete own feed poll votes" on public.public_feed_poll_votes;
create policy "Users can delete own feed poll votes" on public.public_feed_poll_votes
  for delete using (auth.uid() = user_id);

drop policy if exists "Post owners can delete poll votes on own posts" on public.public_feed_poll_votes;
create policy "Post owners can delete poll votes on own posts" on public.public_feed_poll_votes
  for delete using (
    exists (
      select 1 from public.public_feed_posts p
      where p.id = post_id and p.author_id = auth.uid()
    )
  );

-- public_feed_reports: no delete before, but when post is deleted cascade should work
drop policy if exists "Post owners can delete reports on own posts" on public.public_feed_reports;
create policy "Post owners can delete reports on own posts" on public.public_feed_reports
  for delete using (
    exists (
      select 1 from public.public_feed_posts p
      where p.id = post_id and p.author_id = auth.uid()
    )
  );

-- public_feed_saves: existing allows own saves, add owner
drop policy if exists "Post owners can delete saves on own posts" on public.public_feed_saves;
create policy "Post owners can delete saves on own posts" on public.public_feed_saves
  for delete using (
    exists (
      select 1 from public.public_feed_posts p
      where p.id = post_id and p.author_id = auth.uid()
    )
  );

-- public_feed_reposts: existing allows own reposts, add owner
drop policy if exists "Post owners can delete reposts on own posts" on public.public_feed_reposts;
create policy "Post owners can delete reposts on own posts" on public.public_feed_reposts
  for delete using (
    exists (
      select 1 from public.public_feed_posts p
      where p.id = post_id and p.author_id = auth.uid()
    )
  );

-- public_feed_notifications: no delete before — add owner policy for cascade
drop policy if exists "Post owners can delete notifications on own posts" on public.public_feed_notifications;
create policy "Post owners can delete notifications on own posts" on public.public_feed_notifications
  for delete using (
    exists (
      select 1 from public.public_feed_posts p
      where p.id = post_id and p.author_id = auth.uid()
    )
  );

drop policy if exists "Users can delete own feed notifications" on public.public_feed_notifications;
create policy "Users can delete own feed notifications" on public.public_feed_notifications
  for delete using (auth.uid() = user_id);

-- public_feed_posts self: allow ancestor owner to delete descendant (for cascade)
drop policy if exists "Ancestors can delete descendant feed posts" on public.public_feed_posts;
create policy "Ancestors can delete descendant feed posts" on public.public_feed_posts
  for delete using (
    public.user_owns_feed_post_ancestor(id)
  );

-- 2b. Secure definer function for deletion (bypasses RLS on children, preserves ownership check)
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'delete_own_feed_post'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.delete_own_feed_post(p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_author uuid;
begin
  if auth.uid() is null then
    return jsonb_build_object('success', false, 'error', 'unauthorized');
  end if;

  if p_post_id is null then
    return jsonb_build_object('success', false, 'error', 'invalid_post_id');
  end if;

  select author_id into v_author from public.public_feed_posts where id = p_post_id;

  if v_author is null then
    return jsonb_build_object('success', false, 'error', 'not_found');
  end if;

  if v_author <> auth.uid() then
    -- Only owner can delete own post. Admins use service_role and bypass RLS directly.
    return jsonb_build_object('success', false, 'error', 'forbidden');
  end if;

  -- Delete the post; cascade will handle children because this function is
  -- security definer (owner = postgres) and bypasses RLS on child tables.
  delete from public.public_feed_posts where id = p_post_id;

  if not found then
    return jsonb_build_object('success', false, 'error', 'not_found');
  end if;

  return jsonb_build_object('success', true, 'post_id', p_post_id);
end;
$$;

comment on function public.delete_own_feed_post(uuid) is
  'Deletes a public feed post owned by the caller. Security definer so cascade to likes/views/reports/etc bypasses RLS, but ownership is checked inside. Admins use service_role directly.';

revoke all on function public.delete_own_feed_post(uuid) from public, anon;
grant execute on function public.delete_own_feed_post(uuid) to authenticated, service_role;

-- 2c. Ensure original delete policy still exists and is correct
drop policy if exists "Users can delete own feed posts" on public.public_feed_posts;
create policy "Users can delete own feed posts" on public.public_feed_posts
  for delete using (auth.uid() = author_id);

commit;
