-- ============================================================================
-- 202610210002_feed_search_filters.sql
--
-- SEARCH THAT CAN ANSWER A QUESTION, not just match a word.
--
-- The public feed's search was one `body ilike '%' || term || '%'` inside the
-- reader. That is enough to find a word and not enough to do what people
-- expect from a search box in a social feed: show only photos, only polls,
-- only verified authors, only posts above a like threshold, only a date range,
-- only one person's posts. Each of those is a predicate the DATABASE has to
-- apply, because filtering a page of ten rows in the client returns "no
-- results" whenever the matching rows happen to be on page two.
--
-- WHY A NEW FUNCTION INSTEAD OF NEW ARGUMENTS ON THE OLD ONE
--
-- `public_feed_page` is called by both apps with named arguments and is also
-- granted to `anon` for guest views. Replacing it in place with a wider
-- signature would leave two overloads for a moment and PostgREST unable to
-- decide which one a call means. So the body moves to `public_feed_search`
-- with the full filter set, and `public_feed_page` becomes a one-line wrapper
-- that passes nulls — every existing caller keeps working, unchanged, and
-- there is still exactly one implementation of the ranking.
--
-- WHAT IS NOT HERE
--
-- No new table, no new column, no new index: every predicate reads something
-- the reader already loaded (image_path, poll_options, body, created_at, the
-- like metrics it already counts) or a `profiles` row it already joined by id.
-- A search that needs a new index is a search that will be slow on the day it
-- ships; this one reuses `public_feed_posts`' existing expiry/created_at path.
--
-- Re-runnable: `create or replace` for both functions.
-- ============================================================================

begin;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'public_feed_search'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.public_feed_search(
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
  author_verified boolean
)
language sql
stable
security definer
set search_path = public
as $fn$
with recursive
  hidden_authors as (
    select blocked_user_id as uid from public.blocked_users where user_id = auth.uid()
    union
    select user_id as uid from public.blocked_users where blocked_user_id = auth.uid()
  ),
  candidates as (
    select p.*
    from public.public_feed_posts p
    where p.expires_at > now()
      and p.parent_post_id is null
      and not p.hidden
      and not exists (select 1 from hidden_authors h where h.uid = p.author_id)
      and not exists (
        select 1 from public.public_feed_reports r
        where r.post_id = p.id and r.reporter_id = auth.uid()
      )
      and (p_topic is null or p.topic = p_topic)
      and (
        p_search is null
        or btrim(p_search) = ''
        or p.body ilike '%' || btrim(p_search) || '%'
      )
      /* from:someone — matched on the profile's own handle, case-insensitively,
         because that is what a person types. Null means "everyone". */
      and (
        p_author is null
        or btrim(p_author) = ''
        or exists (
          select 1 from public.profiles pa
          where pa.id = p.author_id
            and lower(coalesce(pa.username, '')) = lower(btrim(p_author))
        )
      )
  ),
  descendants as (
    select reply.id, reply.parent_post_id as root_id, reply.created_at
    from public.public_feed_posts reply
    join public.public_feed_posts parent on parent.id = reply.parent_post_id
    where reply.expires_at > now()
      and not reply.hidden
      and parent.parent_post_id is null
    union all
    select child.id, d.root_id, child.created_at
    from public.public_feed_posts child
    join descendants d on child.parent_post_id = d.id
    where child.expires_at > now()
      and not child.hidden
  ),
  thread_metrics as (
    select
      root_id,
      count(*)::integer as total,
      count(*) filter (where created_at > now() - interval '6 hours')::integer as recent
    from descendants
    group by root_id
  ),
  like_metrics as (
    select
      post_id,
      count(*)::integer as total,
      count(*) filter (where created_at > now() - interval '6 hours')::integer as recent
    from public.public_feed_likes
    group by post_id
  ),
  affinity as (
    select p.topic, count(*)::double precision as hits
    from public.public_feed_likes l
    join public.public_feed_posts p on p.id = l.post_id
    where l.user_id = auth.uid()
      and p.topic is not null
      and l.created_at > now() - interval '14 days'
    group by p.topic
  ),
  scored as (
    select
      c.*,
      coalesce(lm.total, 0)  as likes_total,
      coalesce(lm.recent, 0) as likes_recent,
      coalesce(tm.total, 0)  as replies_total,
      coalesce(tm.recent, 0) as replies_recent,
      greatest(
        extract(epoch from (now() - c.created_at))::double precision / 3600.0,
        0.25
      ) as age_hours,
      coalesce(a.hits, 0) as affinity_hits,
      exists (
        select 1 from public.public_feed_post_views v
        where v.post_id = c.id and v.viewer_id = auth.uid()
      ) as already_seen
    from candidates c
    left join like_metrics   lm on lm.post_id = c.id
    left join thread_metrics tm on tm.root_id = c.id
    left join affinity        a on a.topic   = c.topic
  ),
  ranked as (
    select
      s.*,
      (
        (s.likes_recent * 3.0 + s.replies_recent * 5.0)
        + (s.likes_total * 0.6 + s.replies_total * 1.0)
        + (s.view_count * 0.05)
        + 0.5
      )::double precision / power(s.age_hours + 2.0, 1.35) as heat
    from scored s
  )
select
  r.id,
  r.author_id,
  r.body,
  r.whisper_link,
  r.created_at,
  r.edited_at,
  r.expires_at,
  r.parent_post_id,
  r.view_count,
  r.topic,
  (r.image_path is not null) as has_image,
  r.image_preview,
  (r.image_path is not null and r.is_view_once) as photo_view_once,
  r.poll_options,
  r.likes_total   as like_count,
  r.replies_total as reply_count,
  pc.counts       as poll_counts,
  exists (
    select 1 from public.public_feed_likes l
    where l.post_id = r.id and l.user_id = auth.uid()
  ) as viewer_liked,
  exists (
    select 1 from public.public_feed_post_image_views iv
    where iv.post_id = r.id and iv.viewer_id = auth.uid()
  ) as viewer_image_viewed,
  (
    select v.option_index::integer
    from public.public_feed_poll_votes v
    where v.post_id = r.id and v.user_id = auth.uid()
  ) as viewer_vote,
  case lower(coalesce(p_sort, 'new'))
    when 'trending'  then r.heat
    when 'discussed' then
      (r.replies_total * 1000.0)
      + (r.replies_recent * 50.0)
      + (extract(epoch from r.created_at)::double precision / 1.0e12)
    when 'for_you' then
      r.heat
      * (1.0 + least(0.8, r.affinity_hits * 0.2))
      * (case when r.already_seen then 0.35 else 1.0 end)
    else extract(epoch from r.created_at)::double precision
  end as rank_score,
  r.author_role,
  r.featured,
  exists (
    select 1 from public.profiles pr
    where pr.id = r.author_id
      and pr.is_verified
      and pr.verification_expires_at is not null
      and pr.verification_expires_at > now()
  ) as author_verified
from ranked r
left join lateral (
  select array_agg(tally order by idx) as counts
  from (
    select
      g.idx,
      count(v.user_id)::integer as tally
    from generate_subscripts(r.poll_options, 1) as g(idx)
    left join public.public_feed_poll_votes v
      on v.post_id = r.id
     and v.option_index = g.idx - 1
    group by g.idx
  ) tallies
) pc on true
where (p_since   is null or r.created_at >= p_since)
  and (p_until   is null or r.created_at <  p_until)
  and (p_has_image is not true or r.image_path is not null)
  and (
    p_has_poll is not true
    or (r.poll_options is not null and cardinality(r.poll_options) > 0)
  )
  /* has:link — a post that carries a URL in its text or a Whisper link. The
     regex is deliberately naive: this is a discovery filter, not a validator. */
  and (
    p_has_link is not true
    or r.whisper_link is not null
    or r.body ~* 'https?://'
  )
  and (p_min_likes is null or r.likes_total >= p_min_likes)
  and (
    p_verified_only is not true
    or exists (
      select 1 from public.profiles pv
      where pv.id = r.author_id
        and pv.is_verified
        and pv.verification_expires_at is not null
        and pv.verification_expires_at > now()
    )
  )
order by rank_score desc, r.created_at desc
limit greatest(1, least(coalesce(p_limit, 10), 50))
offset greatest(0, least(coalesce(p_offset, 0), 2000));
$fn$;

-- ---------------------------------------------------------------------------
-- The 5-argument reader every existing caller uses. Null filters = "no filter",
-- which is exactly the behaviour it had before this migration.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'public_feed_page'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.public_feed_page(
  p_sort text default 'new',
  p_topic text default null,
  p_search text default null,
  p_limit integer default 10,
  p_offset integer default 0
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
  author_verified boolean
)
language sql
stable
security definer
set search_path = public
as $wrap$
  select *
  from public.public_feed_search(
    p_sort, p_topic, p_search, p_limit, p_offset,
    null, null, null, null, null, null, null, false
  );
$wrap$;

revoke all on function public.public_feed_page(text, text, text, integer, integer) from public;
grant execute on function public.public_feed_page(text, text, text, integer, integer) to authenticated;
do $$
begin
  execute 'grant execute on function public.public_feed_page(text, text, text, integer, integer) to anon';
exception when others then
  raise notice 'anon grant on public_feed_page skipped: %', sqlerrm;
end $$;

revoke all on function public.public_feed_search(text, text, text, integer, integer, text, boolean, boolean, boolean, integer, timestamptz, timestamptz, boolean) from public;
grant execute on function public.public_feed_search(text, text, text, integer, integer, text, boolean, boolean, boolean, integer, timestamptz, timestamptz, boolean) to authenticated;
do $$
begin
  execute 'grant execute on function public.public_feed_search(text, text, text, integer, integer, text, boolean, boolean, boolean, integer, timestamptz, timestamptz, boolean) to anon';
exception when others then
  raise notice 'anon grant on public_feed_search skipped: %', sqlerrm;
end $$;

commit;
