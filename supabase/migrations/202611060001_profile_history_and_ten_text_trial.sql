begin;

-- The allowance belongs to the sender in one conversation. Keep a durable
-- counter so deleting messages cannot restore the free allowance.
create table if not exists public.chat_text_trials (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  used integer not null default 0 check (used between 0 and 10),
  primary key (conversation_id,user_id)
);
alter table public.chat_text_trials enable row level security;
revoke all on public.chat_text_trials from public,anon,authenticated;

insert into public.chat_text_trials(conversation_id,user_id,used)
select conversation_id,sender_id,least(10,count(*))::integer
from public.direct_messages
where image_path is null and audio_path is null and media_kind is null and media_url is null
  and length(trim(coalesce(content,''))) > 0
group by conversation_id,sender_id
on conflict(conversation_id,user_id) do update
  set used=greatest(public.chat_text_trials.used,excluded.used);

create or replace function public.chat_text_trial_remaining(p_conversation_id uuid)
returns integer language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.is_conversation_participant(p_conversation_id) then
    raise exception 'Conversation not found' using errcode='42501';
  end if;
  return 10-coalesce((select used from public.chat_text_trials
    where conversation_id=p_conversation_id and user_id=auth.uid()),0);
end $$;
revoke all on function public.chat_text_trial_remaining(uuid) from public,anon;
grant execute on function public.chat_text_trial_remaining(uuid) to authenticated;

-- One account-scoped read for the inbox, rather than a request per row.
create or replace function public.chat_text_trial_states(p_conversation_ids uuid[])
returns table(conversation_id uuid,remaining integer)
language sql stable security definer set search_path='' as $$
  select c.id,10-coalesce(t.used,0)
  from public.conversations c
  left join public.chat_text_trials t on t.conversation_id=c.id and t.user_id=auth.uid()
  where auth.uid() is not null and auth.uid() in (c.user_a,c.user_b)
    and c.id=any(p_conversation_ids[1:500])
$$;
revoke all on function public.chat_text_trial_states(uuid[]) from public,anon;
grant execute on function public.chat_text_trial_states(uuid[]) to authenticated;

create or replace function public.membership_enforce_chat_access() returns trigger
language plpgsql security definer set search_path='' as $$
declare r jsonb; v_used integer;
begin
  -- Preserve the existing service-import path. Every authenticated direct
  -- insert/RPC uses the same trigger; the client cannot set its own allowance.
  if auth.uid() is null then return new; end if;
  if auth.uid()<>new.sender_id or not public.is_conversation_participant(new.conversation_id) then
    raise exception 'Conversation not found' using errcode='42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.conversation_id::text || ':' || new.sender_id::text,0));
  -- Idempotent retries do not spend a second free text, including ON CONFLICT.
  if new.client_id is not null and exists(select 1 from public.direct_messages
    where conversation_id=new.conversation_id and sender_id=new.sender_id and client_id=new.client_id) then
    return new;
  end if;
  if not exists(select 1 from public.chat_unlocks where user_id=new.sender_id and conversation_id=new.conversation_id) then
    if new.image_path is null and new.audio_path is null and new.media_kind is null and new.media_url is null
       and length(trim(coalesce(new.content,'')))>0 then
      insert into public.chat_text_trials(conversation_id,user_id) values(new.conversation_id,new.sender_id)
        on conflict(conversation_id,user_id) do nothing;
      update public.chat_text_trials set used=used+1
        where conversation_id=new.conversation_id and user_id=new.sender_id and used<10
        returning used into v_used;
      if v_used is null then
        raise exception 'free_text_limit: Your 10 free texts are used. Unlock this chat to continue.' using errcode='WH200';
      end if;
    else
      -- Media keeps its existing membership/payment authorization. Only text
      -- consumes the new trial; existing permanent receipts are never reset.
      r:=public.membership_grant_chat_unlock(new.sender_id,new.conversation_id,false);
      if not (r->>'success')::boolean then raise exception '%',r->>'error' using errcode='WH200'; end if;
    end if;
  end if;
  if not public.membership_allow_request(new.sender_id,'direct_message',1000,86400) then
    raise exception 'Daily message safety limit reached. Try again tomorrow.' using errcode='WH201';
  end if;
  return new;
end $$;

-- Restrict the profile-history APIs, while leaving ordinary public-feed posts
-- public. A public feed is not a private storage or authorization boundary.
create or replace function public.profile_feed_page(p_author uuid,p_limit integer default 40,p_offset integer default 0,p_tab text default 'all')
returns setof jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  with entries as (
    select p.id,p.created_at as activity_at,false as is_repost from public.public_feed_posts p
      where auth.uid()=p_author and p.author_id=p_author and p.author_role is distinct from 'whisper_creator' and public.feed_post_available(p.id)
        and case p_tab when 'all' then true when 'replies' then p.parent_post_id is not null
          when 'media' then p.image_preview is not null else p.parent_post_id is null end
    union all
    select p.id,r.created_at,true from public.public_feed_reposts r join public.public_feed_posts p on p.id=r.post_id
      where auth.uid()=p_author and r.user_id=p_author and public.feed_post_available(p.id)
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
  where auth.uid() = p_author
    and p.author_id = p_author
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

notify pgrst, 'reload schema';
commit;
