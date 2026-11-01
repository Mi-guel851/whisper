-- Bounded public-activity recommendations, stable server pages, authoritative
-- reposts and anonymous profile projections. No private chat/hint data is read.
begin;

create table if not exists public.feed_interest_signals (
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  post_id uuid not null,
  author_id uuid not null references public.profiles(id) on delete cascade,
  topic text,
  interest double precision not null default 0 check (interest between -3 and 3),
  updated_at timestamptz not null default now(),
  primary key (viewer_id, post_id)
);
create index if not exists feed_interest_recent on public.feed_interest_signals(viewer_id, updated_at desc);
alter table public.feed_interest_signals enable row level security;
drop policy if exists "Read own feed interests" on public.feed_interest_signals;
create policy "Read own feed interests" on public.feed_interest_signals for select to authenticated using (viewer_id = auth.uid());
revoke all on public.feed_interest_signals from anon, authenticated;
grant select on public.feed_interest_signals to authenticated;

create table if not exists public.feed_rank_sessions (
  id uuid primary key default gen_random_uuid(),
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  post_ids uuid[] not null,
  before_at timestamptz,
  before_id uuid,
  more_candidates boolean not null default false,
  expires_at timestamptz not null default now() + interval '30 minutes'
);
create index if not exists feed_rank_sessions_expiry on public.feed_rank_sessions(expires_at);
create index if not exists feed_rank_sessions_viewer on public.feed_rank_sessions(viewer_id);
alter table public.feed_rank_sessions enable row level security;
revoke all on public.feed_rank_sessions from anon, authenticated;

create index if not exists feed_recommendation_candidates on public.public_feed_posts(created_at desc, id desc)
  where parent_post_id is null and not hidden;
create index if not exists feed_interest_likes on public.public_feed_likes(user_id, created_at desc, post_id);
create index if not exists feed_interest_replies on public.public_feed_posts(author_id,created_at desc);
create index if not exists feed_interest_saves on public.public_feed_saves(user_id,created_at desc,post_id);

create or replace function public.feed_post_available(p_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, public as $$
  select exists(select 1 from public.public_feed_posts p
    where p.id = p_id and not p.hidden and p.expires_at > now()
      and not exists(select 1 from public.blocked_users b where
        (b.user_id = auth.uid() and b.blocked_user_id = p.author_id) or
        (b.blocked_user_id = auth.uid() and b.user_id = p.author_id))
      and not exists(select 1 from public.public_feed_reports r where r.post_id = p.id and r.reporter_id = auth.uid())
      and not exists(select 1 from public.public_feed_posts parent where parent.id = p.parent_post_id
        and (parent.hidden or parent.expires_at <= now())));
$$;
revoke all on function public.feed_post_available(uuid) from public;
grant execute on function public.feed_post_available(uuid) to anon, authenticated;

-- Explicit public fields only, including metrics. Never return image_path or
-- registered names. Profile readers force anonymous mode and remove link handles.
create or replace function public.feed_public_rows(p_ids uuid[], p_anonymous boolean default false)
returns setof jsonb language sql stable security definer set search_path = pg_catalog, public as $$
  select jsonb_build_object(
    'id', p.id, 'author_id', p.author_id, 'body', p.body,
    'whisper_link', case when p_anonymous then '' else coalesce(p.whisper_link,'') end,
    'created_at', p.created_at, 'edited_at', p.edited_at, 'expires_at', p.expires_at,
    'parent_post_id', p.parent_post_id, 'topic', p.topic,
    'view_count', coalesce(p.view_count, 0), 'author_role', p.author_role,
    'featured', p.featured, 'is_anonymous', p_anonymous or coalesce(p.is_anonymous, true),
    'author_username', null, 'author_display_name', null, 'author_avatar_url', null,
    'has_image', p.image_preview is not null, 'image_preview', p.image_preview,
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
    'viewer_image_viewed', exists(select 1 from public.public_feed_post_image_views i where i.post_id = p.id and i.viewer_id = auth.uid())
  )
  from unnest(p_ids[1:60]) with ordinality requested(id, position)
  join public.public_feed_posts p on p.id = requested.id
  where public.feed_post_available(p.id)
  order by requested.position;
$$;
revoke all on function public.feed_public_rows(uuid[], boolean) from public;
grant execute on function public.feed_public_rows(uuid[], boolean) to anon, authenticated;

create or replace function public.record_feed_interest(p_events jsonb,p_owner uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_viewer uuid := auth.uid(); e jsonb; p public.public_feed_posts%rowtype; delta double precision; kind text;
begin
  if v_viewer is null or p_owner is distinct from v_viewer then raise exception 'Sign in required' using errcode = '42501'; end if;
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 40 then
    raise exception 'Invalid feedback batch' using errcode = '22023';
  end if;
  for e in select value from jsonb_array_elements(p_events) loop
    kind := e->>'kind';
    if kind is null or kind not in ('read', 'skip', 'open', 'not_interested', 'interested') then continue; end if;
    if coalesce(e->>'post_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then continue; end if;
    select * into p from public.public_feed_posts where id = (e->>'post_id')::uuid;
    if not found or p.author_id = v_viewer or not public.feed_post_available(p.id) then continue; end if;
    delta := case kind when 'not_interested' then -3 when 'interested' then 1
      when 'open' then 0.4 when 'skip' then -0.08 else 0.12 end;
    insert into public.feed_interest_signals(viewer_id, post_id, author_id, topic, interest)
      values(v_viewer, p.id, p.author_id, p.topic, delta)
      on conflict(viewer_id, post_id) do update set
        interest = case when kind = 'not_interested' then -3
          when kind = 'interested' then 1
          when feed_interest_signals.interest <= -2 then feed_interest_signals.interest
          when kind = 'read' then greatest(feed_interest_signals.interest,least(0.5,feed_interest_signals.interest+delta))
          else greatest(-1, least(3,feed_interest_signals.interest + delta)) end,
        updated_at = now();
  end loop;
  delete from public.feed_interest_signals where viewer_id = v_viewer and updated_at < now() - interval '30 days';
end;
$$;
revoke all on function public.record_feed_interest(jsonb,uuid) from public;
grant execute on function public.record_feed_interest(jsonb,uuid) to authenticated;

create or replace function public.feed_recommendation_page(
  p_session uuid default null, p_cursor integer default 0, p_limit integer default 30)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_viewer uuid := auth.uid(); s public.feed_rank_sessions%rowtype;
  v_limit integer := greatest(1, least(40, coalesce(p_limit,30)));
  v_cursor integer := greatest(0, coalesce(p_cursor,0));
  v_before timestamptz; v_before_id uuid; v_raw uuid[]; v_ids uuid[]; v_slice uuid[]; v_rows jsonb;
  v_seed uuid := gen_random_uuid();
begin
  if v_viewer is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  -- Indexed, bounded cleanup; no account history, chat or hint data is read.
  delete from public.feed_rank_sessions where id in
    (select id from public.feed_rank_sessions where expires_at < now() order by expires_at limit 64);
  if p_session is not null then
    select * into s from public.feed_rank_sessions where id = p_session and viewer_id = v_viewer;
    if not found then raise exception 'Feed session expired. Refresh the feed.' using errcode = '22023'; end if;
    if v_cursor >= cardinality(s.post_ids) and s.more_candidates then
      v_before := s.before_at; v_before_id := s.before_id; s.id := null;
    end if;
  end if;
  if s.id is null then
    perform pg_advisory_xact_lock(hashtextextended('feed:'||v_viewer::text,0));
    delete from public.feed_rank_sessions where viewer_id=v_viewer and id not in
      (select id from public.feed_rank_sessions where viewer_id=v_viewer order by expires_at desc,id limit 7);
    -- Score at most 1,200 indexed candidates at a time, then continue into
    -- older windows. Thousands of posts do not become one unbounded sort.
    select array_agg(c.id order by c.created_at desc, c.id desc) into v_raw from (
      select p.id, p.created_at from public.public_feed_posts p
      where p.parent_post_id is null and not p.hidden and p.expires_at > now()
        and (v_before is null or (p.created_at,p.id) < (v_before,v_before_id))
        and not exists(select 1 from public.blocked_users b where
          (b.user_id=v_viewer and b.blocked_user_id=p.author_id) or (b.blocked_user_id=v_viewer and b.user_id=p.author_id))
        and not exists(select 1 from public.public_feed_reports r where r.post_id=p.id and r.reporter_id=v_viewer)
        and not exists(select 1 from public.feed_interest_signals i where i.viewer_id=v_viewer and i.post_id=p.id and i.interest<=-2)
      order by p.created_at desc, p.id desc limit 1200
    ) c;
    v_raw := coalesce(v_raw, '{}'::uuid[]);
    with recent_signals as materialized (
      select author_id, topic, interest from public.feed_interest_signals
      where viewer_id = v_viewer and updated_at > now() - interval '30 days'
      order by updated_at desc limit 3000
    ), recent_likes as materialized (
      select post_id from public.public_feed_likes where user_id=v_viewer and created_at>now()-interval '30 days' order by created_at desc limit 2000
    ), recent_reposts as materialized (
      select post_id from public.public_feed_reposts where user_id=v_viewer and created_at>now()-interval '30 days' order by created_at desc limit 1000
    ), recent_replies as materialized (
      select parent_post_id from public.public_feed_posts where author_id=v_viewer and not hidden and parent_post_id is not null
        and created_at>now()-interval '30 days' order by created_at desc limit 1000
    ), recent_saves as materialized (
      select post_id from public.public_feed_saves where user_id=v_viewer and created_at>now()-interval '30 days' order by created_at desc limit 1000
    ), recent_quotes as materialized (
      select quote_post_id from public.public_feed_posts where author_id=v_viewer and not hidden and quote_post_id is not null
        and created_at>now()-interval '30 days' order by created_at desc limit 1000
    ), activity as (
      select * from recent_signals
      union all
      select p.author_id, p.topic, 0.6::double precision from recent_likes l
        join public.public_feed_posts p on p.id = l.post_id
      union all
      select p.author_id, p.topic, 0.8::double precision from recent_reposts r
        join public.public_feed_posts p on p.id = r.post_id
      union all
      select parent.author_id, parent.topic, 0.8::double precision from recent_replies reply
        join public.public_feed_posts parent on parent.id = reply.parent_post_id
      union all
      select p.author_id,p.topic,0.8::double precision from recent_saves s join public.public_feed_posts p on p.id=s.post_id
      union all
      select p.author_id,p.topic,0.6::double precision from recent_quotes q join public.public_feed_posts p on p.id=q.quote_post_id
    ), topics as (
      select topic, greatest(-2, least(3, sum(interest))) as interest from activity where topic is not null group by topic
    ), authors as (
      select author_id, greatest(-2, least(2, sum(interest))) as interest from activity group by author_id
    ), scores as (
      select p.id, p.author_id, p.topic, p.created_at,
        -- Freshness and capped quality; a viral lifetime total cannot swamp
        -- relevance or the exploration share. Reading is a weak signal.
        (1.8 * exp(-greatest(0, extract(epoch from (now()-p.created_at)))/129600.0)
        + least(1.4, ln(1 + (select count(*) from (select 1 from public.public_feed_likes l where l.post_id=p.id limit 500) quality_likes)
          + 2*(select count(*) from (select 1 from public.public_feed_posts r where r.parent_post_id=p.id and not r.hidden and r.expires_at>now() limit 200) quality_replies))/4.0)
        + coalesce(t.interest,0)*0.5 + coalesce(a.interest,0)*0.3
        + (('x'||substr(md5(v_viewer::text||p.id::text||v_seed::text),1,7))::bit(28)::bigint / 268435456.0)*0.5
        - case when exists(select 1 from public.public_feed_post_views v where v.post_id=p.id and v.viewer_id=v_viewer) then 0.6 else 0 end
        ) as score
      from public.public_feed_posts p left join topics t on t.topic=p.topic left join authors a on a.author_id=p.author_id
      where p.id=any(v_raw) and public.feed_post_available(p.id)
        and not exists(select 1 from public.feed_interest_signals i where i.viewer_id=v_viewer and i.post_id=p.id and i.interest<=-2)
    ), diverse as (
      select *, row_number() over(partition by author_id order by score desc,id) as author_position,
        row_number() over(partition by topic order by score desc,id) as topic_position from scores
    ) select array_agg(id order by (score - (author_position-1)*0.65 - (topic_position-1)*0.12) desc, created_at desc,id) into v_ids from diverse;
    select created_at,id into v_before,v_before_id from public.public_feed_posts where id=v_raw[cardinality(v_raw)];
    insert into public.feed_rank_sessions(viewer_id,post_ids,before_at,before_id,more_candidates)
      values(v_viewer,coalesce(v_ids,'{}'::uuid[]),v_before,v_before_id,cardinality(v_raw)=1200) returning * into s;
    v_cursor := 0;
  end if;
  v_slice := s.post_ids[v_cursor+1:v_cursor+v_limit];
  select coalesce(jsonb_agg(returned.item order by returned.position),'[]'::jsonb) into v_rows
    from public.feed_public_rows(v_slice,false) with ordinality as returned(item,position);
  return jsonb_build_object('session_id',s.id,'cursor',least(v_cursor+v_limit,cardinality(s.post_ids)),
    'has_more',v_cursor+v_limit<cardinality(s.post_ids) or s.more_candidates,'rows',v_rows);
end;
$$;
revoke all on function public.feed_recommendation_page(uuid,integer,integer) from public;
grant execute on function public.feed_recommendation_page(uuid,integer,integer) to authenticated;

-- Desired state, not a blind toggle: retries cannot double-repost. PostgreSQL
-- verifies identity and current visibility before reporting a confirmed write.
create or replace function public.set_feed_repost(p_post_id uuid, p_reposted boolean)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_viewer uuid := auth.uid();
begin
  if v_viewer is null then raise exception 'Sign in required' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_viewer::text||p_post_id::text,0));
  if p_reposted then
    if not public.feed_post_available(p_post_id) then raise exception 'That post is no longer available.' using errcode='22023'; end if;
    insert into public.public_feed_reposts(post_id,user_id) values(p_post_id,v_viewer) on conflict do nothing;
  else delete from public.public_feed_reposts where post_id=p_post_id and user_id=v_viewer;
  end if;
  return exists(select 1 from public.public_feed_reposts where post_id=p_post_id and user_id=v_viewer);
end;
$$;
revoke all on function public.set_feed_repost(uuid,boolean) from public;
grant execute on function public.set_feed_repost(uuid,boolean) to authenticated;

create or replace function public.feed_repost_states(p_ids uuid[])
returns table(post_id uuid,repost_count bigint,viewer_reposted boolean)
language sql stable security definer set search_path=pg_catalog,public as $$
  select requested.id,
    (select count(*) from public.public_feed_reposts r where r.post_id=requested.id),
    exists(select 1 from public.public_feed_reposts r where r.post_id=requested.id and r.user_id=auth.uid())
  from unnest(p_ids[1:60]) requested(id) where public.feed_post_available(requested.id);
$$;
revoke all on function public.feed_repost_states(uuid[]) from public;
grant execute on function public.feed_repost_states(uuid[]) to anon,authenticated;

drop function if exists public.profile_feed_page(uuid,integer,integer);
create or replace function public.profile_feed_page(p_author uuid,p_limit integer default 40,p_offset integer default 0,p_tab text default 'all')
returns setof jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  with entries as (
    select p.id,p.created_at as activity_at,false as is_repost from public.public_feed_posts p
      where p.author_id=p_author and p.author_role is distinct from 'whisper_creator' and public.feed_post_available(p.id)
        and case p_tab when 'all' then true when 'replies' then p.parent_post_id is not null
          when 'media' then p.image_preview is not null else p.parent_post_id is null end
    union all
    select p.id,r.created_at,true from public.public_feed_reposts r join public.public_feed_posts p on p.id=r.post_id
      where r.user_id=p_author and public.feed_post_available(p.id)
        and p_tab in ('all','whispers')
        and not exists(select 1 from public.blocked_users b where (b.user_id=auth.uid() and b.blocked_user_id=p_author)
          or (b.blocked_user_id=auth.uid() and b.user_id=p_author))
  ), unique_entries as (
    select distinct on(id) * from entries order by id,activity_at desc,is_repost
  ), page as (
    select * from unique_entries order by activity_at desc,id limit greatest(1,least(60,p_limit)) offset greatest(0,p_offset)
  ) select returned.item || jsonb_build_object('profile_reposted',page.is_repost,'profile_activity_at',page.activity_at)
    from page cross join lateral public.feed_public_rows(array[page.id],true) as returned(item) order by page.activity_at desc,page.id;
$$;
revoke all on function public.profile_feed_page(uuid,integer,integer,text) from public;
grant execute on function public.profile_feed_page(uuid,integer,integer,text) to anon,authenticated;

notify pgrst, 'reload schema';
commit;
