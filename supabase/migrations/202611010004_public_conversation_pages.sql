begin;
create index if not exists feed_conversation_children on public.public_feed_posts(parent_post_id,created_at,id);

-- Return public fields only. Image storage paths and registered names are not
-- part of this contract; clients resolve opted-in identity through existing APIs.
create or replace function public.feed_conversation_post_json(p_id uuid)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object(
 'id',p.id,'author_id',p.author_id,'body',p.body,'whisper_link',p.whisper_link,
 'created_at',p.created_at,'edited_at',p.edited_at,'expires_at',p.expires_at,'parent_post_id',p.parent_post_id,
 'view_count',p.view_count,'topic',p.topic,'has_image',p.image_path is not null,
 'image_preview',p.image_preview,'photo_view_once',p.image_path is not null and p.is_view_once,
 'poll_options',p.poll_options,
 'poll_counts',array(select (select count(*) from public.public_feed_poll_votes v where v.post_id=p.id and v.option_index=option.idx-1)
   from generate_subscripts(p.poll_options,1) option(idx) order by option.idx),
 'viewer_vote',(select v.option_index from public.public_feed_poll_votes v where v.post_id=p.id and v.user_id=auth.uid()),
 'author_role',p.author_role,'featured',p.featured,
 'is_anonymous',p.is_anonymous,'quote_post_id',p.quote_post_id,
 'like_count',(select count(*) from public.public_feed_likes l where l.post_id=p.id),
 'reply_count',(select count(*) from public.public_feed_posts c where c.parent_post_id=p.id and not c.hidden and c.expires_at>now()),
 'viewer_liked',exists(select 1 from public.public_feed_likes l where l.post_id=p.id and l.user_id=auth.uid()),
 'viewer_image_viewed',exists(select 1 from public.public_feed_post_image_views v where v.post_id=p.id and v.viewer_id=auth.uid())
 ) from public.public_feed_posts p where p.id=p_id;
$$;
revoke all on function public.feed_conversation_post_json(uuid) from public,anon,authenticated;

-- Cycle-safe recursion stays in PostgreSQL, and the wire/UI window stays small.
-- UNION deduplicates IDs without an ever-growing path array or a depth cap.
create or replace function public.public_feed_conversation_page(
 p_post_id uuid,p_after_created_at timestamptz default null,p_after_id uuid default null,p_limit integer default 100)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 with recursive
 allowed as not materialized (
  select p.id,p.parent_post_id,p.created_at from public.public_feed_posts p
  where not p.hidden and p.expires_at>now()
   and not exists(select 1 from public.blocked_users b where
    (b.user_id=auth.uid() and b.blocked_user_id=p.author_id) or (b.blocked_user_id=auth.uid() and b.user_id=p.author_id))
   and not exists(select 1 from public.public_feed_reports r where r.post_id=p.id and r.reporter_id=auth.uid())
 ), ancestors as (
  select a.id,a.parent_post_id from allowed a where a.id=p_post_id
  union select a.id,a.parent_post_id from allowed a join ancestors previous on previous.parent_post_id=a.id
 ), root as (select id from ancestors where parent_post_id is null),
 branch as (
  select a.id,a.parent_post_id,a.created_at from allowed a where a.id=(select id from root)
  union select a.id,a.parent_post_id,a.created_at from allowed a join branch parent on a.parent_post_id=parent.id
 ), candidates as (
  select b.* from branch b where b.id<>(select id from root)
   and (p_after_created_at is null or p_after_id is null or (b.created_at,b.id)>(p_after_created_at,p_after_id))
  order by b.created_at,b.id limit greatest(1,least(100,coalesce(p_limit,100)))+1
 ), page as (
  select * from candidates order by created_at,id limit greatest(1,least(100,coalesce(p_limit,100)))
 ), last_row as (select * from page order by created_at desc,id desc limit 1)
 select jsonb_build_object(
  'root',public.feed_conversation_post_json((select id from root)),
  'context',case when p_after_created_at is null then coalesce((select jsonb_agg(public.feed_conversation_post_json(id)) from ancestors where id<>(select id from root)),'[]'::jsonb) else '[]'::jsonb end,
  'rows',coalesce((select jsonb_agg(public.feed_conversation_post_json(p.id) order by p.created_at,p.id) from page p),'[]'::jsonb),
  'has_more',(select count(*) from candidates)>(select count(*) from page),
  'cursor',(select jsonb_build_object('created_at',created_at,'id',id) from last_row)
 );
$$;
revoke all on function public.public_feed_conversation_page(uuid,timestamptz,uuid,integer) from public;
grant execute on function public.public_feed_conversation_page(uuid,timestamptz,uuid,integer) to anon,authenticated;
-- Dashboard totals are aggregates, not 20,000 post rows sent to JavaScript.
create or replace function public.my_feed_totals() returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object('post_views',coalesce(sum(p.view_count),0),
  'live_posts',count(*) filter(where p.expires_at>now()),'posts',count(*))
 from public.public_feed_posts p where p.author_id=auth.uid();
$$;
revoke all on function public.my_feed_totals() from public,anon;
grant execute on function public.my_feed_totals() to authenticated;
notify pgrst,'reload schema';
commit;
