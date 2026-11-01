begin;

do $$ begin
  if to_regclass('public.public_feed_posts') is null then
    raise exception 'Apply the public feed schema before 202611010003_reliable_feed_impressions.sql';
  end if;
end $$;
alter table public.public_feed_posts add column if not exists view_count integer not null default 0;
alter table public.public_feed_posts add column if not exists hidden boolean not null default false;

-- Old ledgers remain readable for historical analytics; new recording no longer
-- depends on their lifetime uniqueness constraints or counter triggers.
create table if not exists public.public_feed_post_views (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(), primary key(post_id,viewer_id)
);
create table if not exists public.public_feed_post_guest_views (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  visitor_key text not null, created_at timestamptz not null default now(), primary key(post_id,visitor_key)
);
alter table public.public_feed_post_views enable row level security;
alter table public.public_feed_post_guest_views enable row level security;
grant select on public.public_feed_post_views,public.public_feed_post_guest_views to service_role;

create table if not exists public.public_feed_impression_events (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  event_id uuid not null,
  actor_key text not null,
  is_guest boolean not null,
  counted boolean not null default true,
  created_at timestamptz not null default clock_timestamp(),
  primary key(post_id,actor_key,event_id)
);
alter table public.public_feed_impression_events enable row level security;
revoke all on public.public_feed_impression_events from public,anon,authenticated,service_role;
grant select on public.public_feed_impression_events to service_role;
create index if not exists feed_impression_actor_recent_idx on public.public_feed_impression_events(post_id,actor_key,created_at desc);
create index if not exists feed_impression_post_day_idx on public.public_feed_impression_events(post_id,created_at);
create index if not exists feed_guest_post_day_idx on public.public_feed_post_guest_views(post_id,created_at);

-- Private implementation, callable only by the two guarded wrappers below.
-- Event IDs make network retries idempotent; a short per-viewer cooldown blocks
-- rapid duplicate surfaces without making a viewer count only once forever.
create or replace function public.record_feed_view_events_internal(p_events jsonb,p_viewer uuid,p_guest uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_event record; v_post record; v_actor text; v_inserted integer; v_recorded integer:=0;
  v_accepted uuid[]:='{}'; v_counted uuid[]:='{}'; v_counts jsonb; v_should_count boolean;
begin
  if p_viewer is null and p_guest is null then raise exception 'Viewer required' using errcode='42501'; end if;
  v_actor := case when p_viewer is not null then 'u:'||encode(sha256(convert_to(p_viewer::text,'UTF8')),'hex') else 'g:'||p_guest::text end;
  for v_event in
    select e."postId" as post_id,e."eventId" as event_id
    from jsonb_to_recordset(p_events) as e("postId" uuid,"eventId" uuid)
    where e."postId" is not null and e."eventId" is not null
    order by e."postId",e."eventId" limit 200
  loop
    v_accepted:=array_append(v_accepted,v_event.event_id);
    select p.id,p.author_id,p.parent_post_id into v_post from public.public_feed_posts p
      where p.id=v_event.post_id and not coalesce(p.hidden,false) and p.expires_at>now();
    if not found then continue; end if;
    if v_post.parent_post_id is not null and not exists(select 1 from public.public_feed_posts parent
      where parent.id=v_post.parent_post_id and not coalesce(parent.hidden,false) and parent.expires_at>now()) then continue; end if;
    if p_viewer is not null and (
      exists(select 1 from public.blocked_users b where (b.user_id=p_viewer and b.blocked_user_id=v_post.author_id)
        or (b.blocked_user_id=p_viewer and b.user_id=v_post.author_id))
      or exists(select 1 from public.public_feed_reports r where r.reporter_id=p_viewer and r.post_id=v_post.id)
    ) then continue; end if;
    perform pg_advisory_xact_lock(hashtextextended(v_post.id::text||v_actor,110103));
    if not exists(select 1 from public.public_feed_impression_events old
      where old.post_id=v_post.id and old.actor_key=v_actor and old.event_id=v_event.event_id) then
      v_should_count := not exists(select 1 from public.public_feed_impression_events recent
        where recent.post_id=v_post.id and recent.actor_key=v_actor and recent.counted
          and recent.created_at>clock_timestamp()-interval '2 seconds');
      -- Persist suppressed nonces too: a lost cooldown receipt must not turn
      -- into another impression when the same request is retried later.
      insert into public.public_feed_impression_events(post_id,event_id,actor_key,is_guest,counted)
        values(v_post.id,v_event.event_id,v_actor,p_viewer is null,v_should_count) on conflict do nothing;
      get diagnostics v_inserted=row_count;
      if v_inserted>0 and v_should_count then
        update public.public_feed_posts target set view_count=coalesce(target.view_count,0)+1 where target.id=v_post.id;
        v_recorded:=v_recorded+1;
      end if;
    end if;
    v_counted:=array_append(v_counted,v_post.id);
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('post_id',p.id,'view_count',coalesce(p.view_count,0))),'[]'::jsonb)
    into v_counts from public.public_feed_posts p where p.id=any(v_counted);
  return jsonb_build_object('counts',v_counts,'accepted',to_jsonb(v_accepted),'recorded',v_recorded);
end;
$$;
revoke all on function public.record_feed_view_events_internal(jsonb,uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.record_feed_view_events(p_events jsonb,p_viewer_id uuid default null,p_visitor_key uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server recorder only' using errcode='42501'; end if;
  return public.record_feed_view_events_internal(p_events,p_viewer_id,p_visitor_key);
end;
$$;
revoke all on function public.record_feed_view_events(jsonb,uuid,uuid) from public,anon,authenticated;
grant execute on function public.record_feed_view_events(jsonb,uuid,uuid) to service_role;

-- Compatibility for installed clients. Caller identity is always auth.uid().
create or replace function public.record_public_feed_impressions(post_ids uuid[])
returns table(post_id uuid,view_count integer)
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_result jsonb; v_events jsonb;
begin
  if auth.uid() is null then return; end if;
  select coalesce(jsonb_agg(jsonb_build_object('postId',requested.id,'eventId',gen_random_uuid())),'[]'::jsonb)
    into v_events from (select distinct unnest(post_ids[1:200]) as id) requested;
  v_result:=public.record_feed_view_events_internal(v_events,auth.uid(),null);
  return query select entry.post_id,entry.view_count from jsonb_to_recordset(v_result->'counts') as entry(post_id uuid,view_count integer);
end;
$$;
revoke all on function public.record_public_feed_impressions(uuid[]) from public,anon;
grant execute on function public.record_public_feed_impressions(uuid[]) to authenticated;

-- Restore any historical total whose old trigger stopped updating. Reapplying
-- the migration never resets totals or counts the same ledger twice.
lock table public.public_feed_post_views,public.public_feed_post_guest_views,public.public_feed_impression_events in share row exclusive mode;
with totals as (
  select all_views.post_id,count(*)::integer as total from (
    select v.post_id from public.public_feed_post_views v union all
    select g.post_id from public.public_feed_post_guest_views g union all
    select e.post_id from public.public_feed_impression_events e where e.counted
  ) all_views group by all_views.post_id
)
update public.public_feed_posts p set view_count=greatest(coalesce(p.view_count,0),totals.total) from totals where p.id=totals.post_id;

-- The activity chart used to omit every guest, even when the post total counted
-- them. Keep the existing series contract and add both guest and repeat events.
create or replace function public.whisper_author_engagement(days integer default 7)
returns table(day date,whispers bigint,profile_views bigint,post_views bigint,post_likes bigint)
language sql stable security definer set search_path=public,pg_temp as $$
  with me as (select auth.uid() as id),
  calendar as (select generate_series(current_date-greatest(1,least(90,coalesce(days,7)))+1,current_date,interval '1 day')::date as day),
  mine as (select p.id from public.public_feed_posts p where p.author_id=(select id from me)),
  views as (
    select v.post_id,v.created_at from public.public_feed_post_views v where v.post_id in(select id from mine)
      and v.created_at>=(select min(day) from calendar) and v.created_at<current_date+1 union all
    select g.post_id,g.created_at from public.public_feed_post_guest_views g where g.post_id in(select id from mine)
      and g.created_at>=(select min(day) from calendar) and g.created_at<current_date+1 union all
    select e.post_id,e.created_at from public.public_feed_impression_events e where e.counted and e.post_id in(select id from mine)
      and e.created_at>=(select min(day) from calendar) and e.created_at<current_date+1
  )
  select c.day,
    (select count(*) from public.messages m where m.recipient_id=(select id from me) and m.created_at>=c.day and m.created_at<c.day+1),
    (select count(*) from public.profile_views p where p.profile_id=(select id from me) and p.created_at>=c.day and p.created_at<c.day+1),
    (select count(*) from views v where v.created_at>=c.day and v.created_at<c.day+1),
    (select count(*) from public.public_feed_likes l where l.post_id in(select id from mine) and l.created_at>=c.day and l.created_at<c.day+1)
  from calendar c order by c.day;
$$;
revoke all on function public.whisper_author_engagement(integer) from public,anon;
grant execute on function public.whisper_author_engagement(integer) to authenticated;

do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') and not exists(
    select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='public_feed_posts') then
    alter publication supabase_realtime add table public.public_feed_posts;
  end if;
end $$;
notify pgrst,'reload schema';
commit;
