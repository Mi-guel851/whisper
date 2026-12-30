-- ============================================================================
-- 202612310001_feed_identity_in_rpc.sql
--
-- AUTHOR IDENTITY INSIDE THE FEED RESPONSE, not in a client waterfall.
--
-- Every feed page used to arrive without identity: `public_feed_search`
-- returned no `is_anonymous` at all, and `feed_public_rows` (the For You /
-- recommendation reader) explicitly nulled the author fields. The native
-- client then hydrated each page with a serial modes query
-- (`public_feed_posts.is_anonymous`) followed by profiles +
-- `public_feed_display_names` + gallery-photo round-trips — up to four
-- extra requests behind every open, refresh and pagination step, for data
-- the feed query had already joined past.
--
-- WHAT THIS ADDS
--
--   1. `public_feed_search_v2(...)` — same arguments and ranking as
--      `public_feed_search` (it wraps it, preserving row order via
--      WITH ORDINALITY), plus `is_anonymous`, `author_username`,
--      `author_display_name`, `author_avatar_url`,
--      `additional_image_previews` and the `identity_resolved` marker.
--   2. `feed_public_rows` now fills those same fields instead of nulls, so
--      the recommendation page (and quote/profile reads through it) carry
--      identity too. `p_anonymous = true` still forces full anonymity.
--
-- PRIVACY — THE GATE IS THE POST'S OWN CHOICE, EXACTLY AS BEFORE
--
-- Identity columns are populated ONLY when the post was explicitly
-- published with `is_anonymous = false`; anonymous rows return nulls.
-- Display name uses the same projection rule as
-- `public_feed_display_names` (202612070001): `profiles.display_name` is
-- never exposed directly, only through this security-definer gate on
-- non-anonymous posts. Username/avatar are the fields the client already
-- selected from `profiles` for those authors. Gallery values are the
-- blurred `image_preview`s only — `image_path` is never selected.
-- Visibility (blocks, reports, expiry, hidden) is unchanged: rows still
-- come from `public_feed_search` / `feed_post_available`, so identity is
-- attached only to posts the viewer could already see.
--
-- ROLLOUT — MANUAL APPLY, CLIENT FALLS BACK UNTIL THEN
--
-- Migrations here are applied by hand. The native client probes
-- `public_feed_search_v2` once per session; while this file is unapplied
-- the probe returns "function does not exist", the client disables v2 for
-- the session and every page uses the old RPC + client hydration. Rows
-- without `identity_resolved` always take that hydration path, so old and
-- new clients, and pre/post-apply databases, all interoperate.
--
-- Re-runnable: `create or replace` for both functions.
-- ============================================================================

begin;

create or replace function public.public_feed_search_v2(
  p_sort text default 'new',
  p_topic text default null,
  p_search text default null,
  p_limit integer default 10,
  p_offset integer default 0,
  p_author text default null,
  p_has_image boolean default null,
  p_has_poll boolean default null,
  p_has_link boolean default null,
  p_min_likes integer default null,
  p_since timestamptz default null,
  p_until timestamptz default null,
  p_verified_only boolean default false
)
returns table (
  id uuid,
  author_id uuid,
  body text,
  whisper_link text,
  created_at timestamptz,
  edited_at timestamptz,
  expires_at timestamptz,
  parent_post_id uuid,
  view_count integer,
  topic text,
  has_image boolean,
  image_preview text,
  photo_view_once boolean,
  poll_options text[],
  like_count integer,
  reply_count integer,
  poll_counts integer[],
  viewer_liked boolean,
  viewer_image_viewed boolean,
  viewer_vote integer,
  rank_score double precision,
  author_role text,
  featured boolean,
  author_verified boolean,
  is_anonymous boolean,
  author_username text,
  author_display_name text,
  author_avatar_url text,
  additional_image_previews text[],
  identity_resolved boolean
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $fn$
  select
    s.id, s.author_id, s.body, s.whisper_link, s.created_at, s.edited_at,
    s.expires_at, s.parent_post_id, s.view_count, s.topic, s.has_image,
    s.image_preview, s.photo_view_once, s.poll_options, s.like_count,
    s.reply_count, s.poll_counts, s.viewer_liked, s.viewer_image_viewed,
    s.viewer_vote, s.rank_score, s.author_role, s.featured,
    s.author_verified,
    coalesce(p.is_anonymous, true) as is_anonymous,
    case when coalesce(p.is_anonymous, true) then null else pr.username end
      as author_username,
    case when coalesce(p.is_anonymous, true) then null
         else nullif(btrim(pr.display_name), '') end
      as author_display_name,
    case when coalesce(p.is_anonymous, true) then null else pr.avatar_url end
      as author_avatar_url,
    case
      when s.has_image is true and s.photo_view_once is false then (
        select array_agg(ph.image_preview order by ph.image_index)
          from public.public_feed_post_photos ph
         where ph.post_id = s.id
      )
      else null
    end as additional_image_previews,
    true as identity_resolved
  from public.public_feed_search(
    p_sort, p_topic, p_search, p_limit, p_offset,
    p_author, p_has_image, p_has_poll, p_has_link, p_min_likes,
    p_since, p_until, p_verified_only
  ) with ordinality as s(
    id, author_id, body, whisper_link, created_at, edited_at, expires_at,
    parent_post_id, view_count, topic, has_image, image_preview,
    photo_view_once, poll_options, like_count, reply_count, poll_counts,
    viewer_liked, viewer_image_viewed, viewer_vote, rank_score,
    author_role, featured, author_verified, ord
  )
  join public.public_feed_posts p on p.id = s.id
  left join public.profiles pr
    on pr.id = p.author_id and coalesce(p.is_anonymous, true) = false
  order by s.ord;
$fn$;

comment on function public.public_feed_search_v2(text, text, text, integer, integer, text, boolean, boolean, boolean, integer, timestamptz, timestamptz, boolean) is
  'public_feed_search plus author identity (only for explicitly non-anonymous posts) and gallery previews, resolved in the feed response.';

revoke all on function public.public_feed_search_v2(text, text, text, integer, integer, text, boolean, boolean, boolean, integer, timestamptz, timestamptz, boolean) from public;
grant execute on function public.public_feed_search_v2(text, text, text, integer, integer, text, boolean, boolean, boolean, integer, timestamptz, timestamptz, boolean) to authenticated;
do $$
begin
  execute 'grant execute on function public.public_feed_search_v2(text, text, text, integer, integer, text, boolean, boolean, boolean, integer, timestamptz, timestamptz, boolean) to anon';
exception when others then
  raise notice 'anon grant on public_feed_search_v2 skipped: %', sqlerrm;
end $$;

-- The For You / recommendation rows: same body as 202611240002, with the
-- identity fields filled under the same non-anonymous gate instead of
-- hard-coded nulls, gallery previews attached, and the resolved marker set.
create or replace function public.feed_public_rows(p_ids uuid[], p_anonymous boolean default false)
returns setof jsonb language sql stable security definer set search_path = pg_catalog, public as $$
  select jsonb_build_object(
    'id', p.id, 'author_id', p.author_id, 'body', p.body,
    'whisper_link', case when p_anonymous then '' else coalesce(p.whisper_link,'') end,
    'created_at', p.created_at, 'edited_at', p.edited_at, 'expires_at', p.expires_at,
    'parent_post_id', p.parent_post_id, 'topic', p.topic,
    'view_count', coalesce(p.view_count, 0), 'author_role', p.author_role,
    'featured', p.featured, 'is_anonymous', p_anonymous or coalesce(p.is_anonymous, true),
    'author_username', case when p_anonymous or coalesce(p.is_anonymous, true) then null else pr.username end,
    'author_display_name', case when p_anonymous or coalesce(p.is_anonymous, true) then null else nullif(btrim(pr.display_name), '') end,
    'author_avatar_url', case when p_anonymous or coalesce(p.is_anonymous, true) then null else pr.avatar_url end,
    'identity_resolved', true,
    -- Same membership-badge rule public_feed_verified_author_ids applies
    -- client-side today; in the response it saves that extra round-trip.
    'author_verified', public.membership_badge_type(p.author_id) is not null,
    'has_image', p.image_preview is not null, 'image_preview', p.image_preview,
    'additional_image_previews', case
      when p.image_preview is not null and p.is_view_once is false then (
        select array_agg(ph.image_preview order by ph.image_index)
          from public.public_feed_post_photos ph
         where ph.post_id = p.id
      )
      else null
    end,
    'photo_view_once', p.is_view_once, 'poll_options', p.poll_options,
    'poll_counts', array(select (select count(*) from public.public_feed_poll_votes v where v.post_id=p.id and v.option_index=option.idx-1)
      from generate_subscripts(p.poll_options,1) option(idx) order by option.idx),
    'viewer_vote', (select v.option_index from public.public_feed_poll_votes v where v.post_id=p.id and v.user_id=auth.uid()),
    'quote_post_id', p.quote_post_id,
    'quoted_post', case when public.feed_post_available(p.quote_post_id) then
      (select jsonb_build_object('id',q.id,'author_id',q.author_id,'body',q.body,'created_at',q.created_at,'expires_at',q.expires_at)
        from public.public_feed_posts q where q.id=p.quote_post_id) else null end,
    'like_count', (select count(*) from public.public_feed_likes l where l.post_id = p.id),
    'reply_count', (with recursive descendants(id) as (
      select r.id from public.public_feed_posts r where r.parent_post_id=p.id and not r.hidden and r.expires_at>now()
      union select r.id from public.public_feed_posts r join descendants d on r.parent_post_id=d.id where not r.hidden and r.expires_at>now()
    ) select count(*) from descendants),
    'repost_count', (select count(*) from public.public_feed_reposts r where r.post_id = p.id),
    'viewer_liked', exists(select 1 from public.public_feed_likes l where l.post_id = p.id and l.user_id = auth.uid()),
    'viewer_image_viewed', exists(select 1 from public.public_feed_post_image_views i where i.post_id = p.id and i.viewer_id = auth.uid()),
    'detected_language', case when p.language_version=2 then p.detected_language else null end
  )
  from unnest(p_ids[1:60]) with ordinality requested(id, position)
  join public.public_feed_posts p on p.id = requested.id
  left join public.profiles pr
    on pr.id = p.author_id
   and not coalesce(p_anonymous, false)
   and coalesce(p.is_anonymous, true) = false
  where public.feed_post_available(p.id)
  order by requested.position;
$$;

revoke all on function public.feed_public_rows(uuid[], boolean) from public;
grant execute on function public.feed_public_rows(uuid[], boolean) to anon, authenticated;

commit;
