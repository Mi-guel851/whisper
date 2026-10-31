begin;
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
alter table public.public_feed_posts add column if not exists search_document tsvector
  generated always as (setweight(to_tsvector('simple', coalesce(body, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(topic, '')), 'B')) stored;
create index if not exists whisper_post_search_document_idx on public.public_feed_posts using gin(search_document)
  where parent_post_id is null and not hidden;
create index if not exists whisper_profile_search_prefix_idx on public.profiles(lower(anon_name) text_pattern_ops);
do $indexes$ declare v_schema text; begin
  select n.nspname into v_schema from pg_extension e join pg_namespace n on n.oid=e.extnamespace where e.extname='pg_trgm';
  execute format('create index if not exists whisper_post_search_trigram_idx on public.public_feed_posts using gin(lower(body) %I.gin_trgm_ops) where parent_post_id is null and not hidden', v_schema);
  execute format('create index if not exists whisper_people_search_trigram_idx on public.profiles using gin(lower(anon_name) %I.gin_trgm_ops)', v_schema);
end $indexes$;

-- Resolve the extension's actual schema without moving existing operators.
do $install$ declare v_schema text; begin
  select n.nspname into v_schema from pg_extension e join pg_namespace n on n.oid=e.extnamespace where e.extname='pg_trgm';
  execute replace($ddl$
create or replace function public.search_whisper_posts(
  p_query text default '', p_sort text default 'top', p_topic text default null,
  p_cursor jsonb default null, p_limit integer default 20, p_filters jsonb default '{}'
) returns jsonb language plpgsql stable security definer set search_path = public, extensions as $fn$
declare
  v_text text := left(btrim(coalesce(p_query,'')), 100);
  v_limit integer := least(greatest(coalesce(p_limit,20),1),50);
  v_asof timestamptz := least(now(), coalesce((p_cursor->>'asof')::timestamptz,now()));
  v_binding text := md5(coalesce(auth.uid()::text,'guest') || coalesce(p_query,'') || coalesce(p_sort,'') || coalesce(p_topic,'') || coalesce(p_filters,'{}')::text);
  v_query tsquery; v_prefix text; v_result jsonb;
begin
  if p_cursor is not null and p_cursor->>'binding' is distinct from v_binding then
    raise exception 'Search changed; start a new query' using errcode='22023';
  end if;
  select string_agg(quote_literal(word) || ':*',' & ') into v_prefix
    from unnest(tsvector_to_array(to_tsvector('simple',v_text))) word;
  v_query := coalesce(v_prefix,'')::tsquery;
  with eligible as materialized (
    select p.*, likes.total as likes_total,
      case when v_text='' then 0 else ts_rank_cd(p.search_document,v_query,32)::double precision * 100
        + case when lower(p.body)=lower(v_text) then 20 else 0 end
        + __TRGM_SCHEMA__.word_similarity(lower(v_text),lower(p.body)) * 4 end
        + least(3.0,ln(1.0+likes.at_snapshot))
        + 1.0/(1.0+greatest(0,extract(epoch from (v_asof-p.created_at))/3600.0)) as search_score,
      exists(select 1 from public.profiles pr where pr.id=p.author_id and pr.is_verified
        and pr.verification_expires_at > now()) as verified
    from public.public_feed_posts p
    cross join lateral (select count(*)::integer total,
      count(*) filter(where l.created_at<=v_asof)::integer at_snapshot
      from public.public_feed_likes l where l.post_id=p.id) likes
    where p.parent_post_id is null and not p.hidden and p.expires_at>now() and p.created_at<=v_asof
      and (p_topic is null or p.topic=p_topic)
      and (v_text='' or p.search_document @@ v_query or
        (length(v_text) between 3 and 40 and strpos(v_text,' ')=0 and lower(p.body) OPERATOR(__TRGM_SCHEMA__.%>) lower(v_text)))
      and not exists(select 1 from public.blocked_users b where
        (b.user_id=auth.uid() and b.blocked_user_id=p.author_id) or (b.blocked_user_id=auth.uid() and b.user_id=p.author_id))
      and not exists(select 1 from public.public_feed_reports r where r.post_id=p.id and r.reporter_id=auth.uid())
      and (nullif(p_filters->>'author','') is null or exists(select 1 from public.profiles a where a.id=p.author_id and
        (lower(a.anon_name)=lower(p_filters->>'author') or lower(a.username)=lower(p_filters->>'author'))))
      and (coalesce((p_filters->>'has_image')::boolean,false)=false or p.image_path is not null)
      and (coalesce((p_filters->>'has_poll')::boolean,false)=false or cardinality(p.poll_options)>0)
      and (coalesce((p_filters->>'has_link')::boolean,false)=false or nullif(p.whisper_link,'') is not null or p.body ~* 'https?://')
      and (nullif(p_filters->>'since','') is null or p.created_at>=(p_filters->>'since')::timestamptz)
      and (nullif(p_filters->>'until','') is null or p.created_at<(p_filters->>'until')::timestamptz)
      and (nullif(p_filters->>'min_likes','') is null or likes.total>=greatest(0,least(1000000,(p_filters->>'min_likes')::integer)))
      and not exists(select 1 from (select jsonb_array_elements_text(coalesce(p_filters->'phrases','[]')) value limit 8) phrase
        where strpos(lower(p.body),lower(phrase.value))=0)
      and not exists(select 1 from (select jsonb_array_elements_text(coalesce(p_filters->'excluded','[]')) value limit 8) excluded
        where p.search_document @@ phraseto_tsquery('simple',excluded.value))
  ), ranked as (
    select e.*, case when p_sort='latest' then 0::double precision else e.search_score::double precision end ordering_score
    from eligible e where coalesce((p_filters->>'verified_only')::boolean,false)=false or e.verified
  ), picked as materialized (
    select * from ranked r where p_cursor is null or
      (r.ordering_score,r.created_at,r.id)<((p_cursor->>'score')::double precision,(p_cursor->>'created')::timestamptz,(p_cursor->>'id')::uuid)
    order by ordering_score desc,created_at desc,id desc limit v_limit+1
  ), page as materialized (select * from picked order by ordering_score desc,created_at desc,id desc limit v_limit),
  replies as (
    with recursive descendants as (
      select child.id, child.parent_post_id root from public.public_feed_posts child join page on page.id=child.parent_post_id
      where child.expires_at>now() and not child.hidden
      union all
      select child.id,d.root from public.public_feed_posts child join descendants d on child.parent_post_id=d.id
      where child.expires_at>now() and not child.hidden
    ) select root,count(*)::integer total from descendants group by root
  ), rendered as (
    select r.id,r.created_at,r.ordering_score,jsonb_build_object(
      'id',r.id,'author_id',r.author_id,'body',r.body,'whisper_link',r.whisper_link,'created_at',r.created_at,
      'edited_at',r.edited_at,'expires_at',r.expires_at,'parent_post_id',r.parent_post_id,'topic',r.topic,
      'view_count',r.view_count,'has_image',r.image_path is not null,'image_preview',r.image_preview,
      'additional_image_previews',to_jsonb(r)->'additional_image_previews',
      'photo_view_once',r.image_path is not null and r.is_view_once,'poll_options',r.poll_options,
      'like_count',r.likes_total,'reply_count',coalesce(replies.total,0),'author_role',r.author_role,
      'featured',r.featured,'author_verified',r.verified,'is_anonymous',true,
      'viewer_liked',exists(select 1 from public.public_feed_likes where post_id=r.id and user_id=auth.uid()),
      'viewer_image_viewed',exists(select 1 from public.public_feed_post_image_views where post_id=r.id and viewer_id=auth.uid()),
      'viewer_vote',(select option_index from public.public_feed_poll_votes where post_id=r.id and user_id=auth.uid()),
      'poll_counts',(select jsonb_agg(total order by idx) from (
        select g.idx,count(v.user_id)::integer total from generate_subscripts(r.poll_options,1) g(idx)
        left join public.public_feed_poll_votes v on v.post_id=r.id and v.option_index=g.idx-1 group by g.idx) tally),
      'rank_score',r.ordering_score) payload from page r left join replies on replies.root=r.id
  ) select jsonb_build_object('rows',coalesce((select jsonb_agg(payload order by ordering_score desc,created_at desc,id desc) from rendered),'[]'),
    'has_more',(select count(*)>v_limit from picked),'cursor',case when (select count(*)>v_limit from picked) then
      (select jsonb_build_object('binding',v_binding,'asof',v_asof,'score',ordering_score,'created',created_at,'id',id)
       from page order by ordering_score,created_at,id limit 1) else null end) into v_result;
  return v_result;
end $fn$;
$ddl$, '__TRGM_SCHEMA__', quote_ident(v_schema));
end $install$;
revoke all on function public.search_whisper_posts(text,text,text,jsonb,integer,jsonb) from public;
grant execute on function public.search_whisper_posts(text,text,text,jsonb,integer,jsonb) to anon,authenticated;

do $install$ declare v_schema text; begin
  select n.nspname into v_schema from pg_extension e join pg_namespace n on n.oid=e.extnamespace where e.extname='pg_trgm';
  execute replace($ddl$
create or replace function public.search_whisper_people(p_query text,p_handle text default null,p_cursor jsonb default null,p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path=public,extensions as $fn$
declare
  v_query text:=lower(left(btrim(coalesce(p_query,'')),100));
  v_like text:=replace(replace(replace(v_query,chr(92),chr(92)||chr(92)),'%',chr(92)||'%'),'_',chr(92)||'_');
  v_limit integer:=least(greatest(coalesce(p_limit,20),1),50);
  v_binding text:=md5(coalesce(auth.uid()::text,'')||v_query||coalesce(p_handle,''));
  v_result jsonb;
begin
  if auth.uid() is null or v_query='' then return jsonb_build_object('rows','[]'::jsonb,'has_more',false,'cursor',null); end if;
  if p_cursor is not null and p_cursor->>'binding' is distinct from v_binding then raise exception 'Search changed; start a new query' using errcode='22023'; end if;
  with matches as (
    select p.id,p.anon_name,
      case when p_handle is not null and lower(p.username)=lower(p_handle) then 2.0
        when lower(p.anon_name)=v_query then 1.0 when lower(p.anon_name) like v_like||'%' then 0.9
        when strpos(lower(p.anon_name),v_query)>0 then 0.75
        else __TRGM_SCHEMA__.similarity(lower(p.anon_name),v_query)*0.7 end::double precision score
    from public.profiles p where p.anon_name is not null and
      (lower(p.anon_name) like v_like||'%' or
       (length(v_query)>=3 and lower(p.anon_name) like '%'||v_like||'%') or
       (length(v_query)>=3 and lower(p.anon_name) OPERATOR(__TRGM_SCHEMA__.%) v_query) or
       (p_handle is not null and lower(p.username)=lower(p_handle)))
      and not exists(select 1 from public.blocked_users b where
        (b.user_id=auth.uid() and b.blocked_user_id=p.id) or (b.blocked_user_id=auth.uid() and b.user_id=p.id))
  ), picked as materialized (
    select * from matches m where p_cursor is null or m.score<(p_cursor->>'score')::double precision or
      (m.score=(p_cursor->>'score')::double precision and (lower(m.anon_name),m.id)>((p_cursor->>'name'),(p_cursor->>'id')::uuid))
    order by score desc,lower(anon_name),id limit v_limit+1
  ), page as materialized (select * from picked order by score desc,lower(anon_name),id limit v_limit)
  select jsonb_build_object('rows',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.anon_name,
      'friend',exists(select 1 from public.friends f where (f.user_id=auth.uid() and f.friend_id=p.id) or (f.friend_id=auth.uid() and f.user_id=p.id)))
      order by p.score desc,lower(p.anon_name),p.id) from page p),'[]'),
    'has_more',(select count(*)>v_limit from picked),'cursor',case when (select count(*)>v_limit from picked) then
      (select jsonb_build_object('binding',v_binding,'score',score,'name',lower(anon_name),'id',id) from page
       order by score,lower(anon_name) desc,id desc limit 1) else null end) into v_result;
  return v_result;
end $fn$;
$ddl$, '__TRGM_SCHEMA__', quote_ident(v_schema));
end $install$;
revoke all on function public.search_whisper_people(text,text,jsonb,integer) from public,anon;
grant execute on function public.search_whisper_people(text,text,jsonb,integer) to authenticated;
commit;
