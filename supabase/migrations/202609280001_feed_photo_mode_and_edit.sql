-- ===========================================================================
-- THE PUBLIC FEED'S PHOTO MODE, AND EDITING YOUR OWN POST
--
-- Two features, one migration, because they are the same shape of change: a
-- fact about a post that the author chooses and every reader has to be told.
--
--   1. A photo is ORDINARY unless the author says otherwise. Ordinary means
--      what a photo means anywhere else: public, permanent, no look to spend.
--      View-once remains the deliberate choice, and it is what every existing
--      row already is — hence the `default true` below, which is exactly the
--      behaviour posts have today. Nothing already written changes meaning.
--
--   2. A post's text can be corrected for ten minutes after it is written.
--      Enforced by `edit_own_feed_post()`, never by an UPDATE policy: a policy
--      that let a client rewrite a row it named would let it rewrite any row it
--      named, which is why none has ever existed on this table.
--
-- WHY `is_view_once` IS NOT RETURNED TO CLIENTS — AND `photo_view_once` IS
--
-- `image_path` is never handed to a browser: the Cloudinary public id embeds the
-- author's id, and correlating two anonymous posts to one author is the leak
-- that matters in this feed. So an ordinary photo is served through
-- `/api/feed/photo?post=<id>` — a public, cacheable address that carries no
-- author identity — and the readers below return only the *mode*:
-- `photo_view_once`, true when the viewer gets one look and false when the photo
-- is an ordinary one. A client builds the address from the post id it already
-- has.
--
-- THE DIRECTION OF THE FLAG, SPELLED OUT BECAUSE IT WAS ONCE INVERTED. Every
-- reader below projects `is_view_once` — the column — straight through, and the
-- name means exactly one thing on both sides of the wire: `photo_view_once =
-- true` is a one-look whisper, `photo_view_once = false` is an ordinary photo.
-- It is never `not is_view_once`. An earlier revision of this file negated it,
-- which made every ordinary photo read as a whisper and every whisper read as an
-- ordinary one — the precise opposite of the author's choice, on both clients.
-- `tests/feed-photo-mode.test.mjs` now holds that expression.
--
-- IF AN EARLIER REVISION OF THIS FILE WAS ALREADY APPLIED: re-run this one. Every
-- statement is idempotent (`add column if not exists`, `drop function if exists`
-- before each create, `create or replace` for the edit function), so re-running
-- it repairs the three readers in place.
--
-- ORDER OF APPLICATION: this migration and the route changes in the same release
-- go together. The route degrades gracefully either way (`/api/coins/feed-post`
-- retries the insert without the column, and refuses a *normal* photo rather than
-- silently storing a view-once one), so applying the code first and the SQL
-- second cannot publish a photo with the wrong mode.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. The two facts
-- ---------------------------------------------------------------------------

alter table public.public_feed_posts
  add column if not exists is_view_once boolean not null default true,
  add column if not exists edited_at timestamptz;

comment on column public.public_feed_posts.is_view_once is
  'true (default, and what every pre-migration row is) = one look per viewer, served by /api/feed/photo through the per-viewer receipt. false = an ordinary photo, served publicly by /api/feed/photo?post= and safe to cache, share and preview.';
comment on column public.public_feed_posts.edited_at is
  'When the author last corrected the body, set only by edit_own_feed_post(). Null for a post that has never been edited.';

-- No extra index: an ordinary photo is fetched by primary key on the public
-- route, and the mode rides on the row that lookup already reads.

-- ---------------------------------------------------------------------------
-- 2. The readers, re-created from their 202609160001 / 202609060001 bodies with
--    exactly two additions each: `photo_view_once` in place of any path, and
--    `edited_at` so a corrected post can say so.
-- ---------------------------------------------------------------------------

drop function if exists public.public_feed_page(text, text, text, integer, integer);
create function public.public_feed_page(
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
order by rank_score desc, r.created_at desc
limit greatest(1, least(coalesce(p_limit, 10), 50))
offset greatest(0, least(coalesce(p_offset, 0), 2000));
$fn$;


revoke all on function public.public_feed_page(text, text, text, integer, integer) from public;
grant execute on function public.public_feed_page(text, text, text, integer, integer) to authenticated;

drop function if exists public.public_feed_thread(uuid);
create function public.public_feed_thread(p_post_id uuid)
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
as $$
with recursive
  hidden_authors as (
    select blocked_user_id as uid from public.blocked_users where user_id = auth.uid()
    union
    select user_id as uid from public.blocked_users where blocked_user_id = auth.uid()
  ),
  branch as (
    select p.*
    from public.public_feed_posts p
    where p.parent_post_id = p_post_id
      and p.expires_at > now()
      and not p.hidden
    union all
    select child.*
    from public.public_feed_posts child
    join branch b on child.parent_post_id = b.id
    where child.expires_at > now()
      and not child.hidden
  ),
  limited as (
    select b.*
    from branch b
    where not exists (select 1 from hidden_authors h where h.uid = b.author_id)
      and not exists (
        select 1 from public.public_feed_reports r
        where r.post_id = b.id and r.reporter_id = auth.uid()
      )
    order by b.created_at desc
    limit 200
  )
select
  b.id,
  b.author_id,
  b.body,
  b.whisper_link,
  b.created_at,
  b.edited_at,
  b.expires_at,
  b.parent_post_id,
  b.view_count,
  b.topic,
  (b.image_path is not null) as has_image,
  b.image_preview,
  (b.image_path is not null and b.is_view_once) as photo_view_once,
  b.poll_options,
  (select count(*)::integer from public.public_feed_likes l where l.post_id = b.id) as like_count,
  (select count(*)::integer from public.public_feed_posts c
    where c.parent_post_id = b.id and c.expires_at > now() and not c.hidden) as reply_count,
  null::integer[] as poll_counts,
  exists (
    select 1 from public.public_feed_likes l
    where l.post_id = b.id and l.user_id = auth.uid()
  ) as viewer_liked,
  exists (
    select 1 from public.public_feed_post_image_views iv
    where iv.post_id = b.id and iv.viewer_id = auth.uid()
  ) as viewer_image_viewed,
  null::integer as viewer_vote,
  extract(epoch from b.created_at)::double precision as rank_score,
  b.author_role,
  b.featured,
  exists (
    select 1 from public.profiles pr
    where pr.id = b.author_id
      and pr.is_verified
      and pr.verification_expires_at is not null
      and pr.verification_expires_at > now()
  ) as author_verified
from limited b
order by b.created_at asc;
$$;


revoke all on function public.public_feed_thread(uuid) from public;
grant execute on function public.public_feed_thread(uuid) to authenticated;

drop function if exists public.public_feed_saved(integer, integer);
create function public.public_feed_saved(
  p_limit integer default 20,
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
  saved_at timestamptz,
  author_role text
)
language sql
stable
security definer
set search_path = public
as $$
  with blocked as (
    select blocked_user_id as uid from public.blocked_users where user_id = auth.uid()
    union
    select user_id as uid from public.blocked_users where blocked_user_id = auth.uid()
  )
  select
    p.id,
    p.author_id,
    p.body,
    p.whisper_link,
    p.created_at,
  p.edited_at,
    p.expires_at,
    p.parent_post_id,
    p.view_count,
    p.topic,
    (p.image_path is not null) as has_image,
    p.image_preview,
  (p.image_path is not null and p.is_view_once) as photo_view_once,
    p.poll_options,
    (select count(*)::integer from public.public_feed_likes l where l.post_id = p.id) as like_count,
    (select count(*)::integer from public.public_feed_posts c
       where c.parent_post_id = p.id and c.expires_at > now()) as reply_count,
    pc.counts as poll_counts,
    exists (
      select 1 from public.public_feed_likes l
      where l.post_id = p.id and l.user_id = auth.uid()
    ) as viewer_liked,
    exists (
      select 1 from public.public_feed_post_image_views iv
      where iv.post_id = p.id and iv.viewer_id = auth.uid()
    ) as viewer_image_viewed,
    (
      select v.option_index::integer
      from public.public_feed_poll_votes v
      where v.post_id = p.id and v.user_id = auth.uid()
    ) as viewer_vote,
    s.created_at as saved_at,
    p.author_role
  from public.public_feed_saves s
  join public.public_feed_posts p on p.id = s.post_id
  left join lateral (
    select array_agg(tally order by idx) as counts
    from (
      select
        g.idx,
        count(v.user_id)::integer as tally
      from generate_subscripts(p.poll_options, 1) as g(idx)
      left join public.public_feed_poll_votes v
        on v.post_id = p.id
       and v.option_index = g.idx - 1
      group by g.idx
    ) tallies
  ) pc on true
  where s.user_id = auth.uid()
    and p.expires_at > now()
    and p.author_id not in (select uid from blocked)
  order by s.created_at desc
  limit greatest(1, least(coalesce(p_limit, 20), 50))
  offset greatest(0, coalesce(p_offset, 0))
$$;


revoke all on function public.public_feed_saved(integer, integer) from public;
grant execute on function public.public_feed_saved(integer, integer) to authenticated;

comment on function public.public_feed_saved(integer, integer) is
  'The signed-in user''s saved feed posts, newest save first. Same columns as public_feed_page plus saved_at, author_role, photo_view_once and edited_at.';

-- ---------------------------------------------------------------------------
-- 3. Editing your own post, for ten minutes
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'edit_own_feed_post'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.edit_own_feed_post(
  p_post_id uuid,
  p_body text
)
returns table (id uuid, body text, edited_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_post public.public_feed_posts;
  v_body text := btrim(coalesce(p_body, ''));
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;

  select * into v_post from public.public_feed_posts p where p.id = p_post_id;
  if not found then
    raise exception 'That whisper no longer exists' using errcode = 'P0002';
  end if;

  -- The author, checked here because there is no UPDATE policy that could.
  if v_post.author_id <> v_uid then
    raise exception 'Only the author can edit a whisper' using errcode = '42501';
  end if;

  -- TEN MINUTES, measured from posting rather than from the last edit, so a
  -- series of small corrections cannot hold a post open forever.
  if now() - v_post.created_at > interval '10 minutes' then
    raise exception 'The edit window has closed' using errcode = '22023';
  end if;

  if char_length(v_body) = 0 then
    raise exception 'A whisper needs some words' using errcode = '22023';
  end if;
  if char_length(v_body) > 600 then
    raise exception 'That whisper is too long' using errcode = '22023';
  end if;

  -- The table is ALIASED and the key is qualified, and that is not style: this
  -- function's `returns table (id uuid, body text, edited_at timestamptz)`
  -- declares OUT parameters with the same names as the columns, so an
  -- unqualified `where id = p_post_id` is ambiguous — and PL/pgSQL resolves a
  -- conflict like that by raising, which made every edit fail with
  -- `column reference "id" is ambiguous` before this line was qualified.
  update public.public_feed_posts as target
     set body = v_body,
         edited_at = now()
   where target.id = p_post_id;

  return query
    select p.id, p.body, p.edited_at
      from public.public_feed_posts p
     where p.id = p_post_id;
end;
$$;

comment on function public.edit_own_feed_post(uuid, text) is
  'Corrects the body of your own feed post within ten minutes of writing it. The window, the authorship and the length limit are enforced here because the table has no client UPDATE policy, deliberately.';

revoke all on function public.edit_own_feed_post(uuid, text) from public;
grant execute on function public.edit_own_feed_post(uuid, text) to authenticated;
