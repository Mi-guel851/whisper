begin;

do $$ begin
  if to_regclass('public.public_feed_posts') is null or
     not exists(select 1 from information_schema.columns where table_schema='public' and table_name='public_feed_posts' and column_name='poll_options') then
    raise exception 'Apply the public feed chain through 202608220003_public_feed_premium.sql before the moderation gate';
  end if;
  if to_regclass('public.public_feed_post_photos') is null then
    raise exception 'Apply 202610010001_verified_feed_photo_galleries.sql before the moderation gate';
  end if;
end $$;

-- An API call alone is insufficient: clients can call REST and security-definer
-- edit/creator RPCs themselves. Only the server may issue a content receipt.
create table if not exists public.feed_content_approvals (
  author_id uuid not null references auth.users(id) on delete cascade,
  fingerprint bytea not null,
  image_paths text[] not null default '{}',
  image_previews text[] not null default '{}',
  expires_at timestamptz not null,
  primary key (author_id, fingerprint)
);
alter table public.feed_content_approvals enable row level security;
revoke all on public.feed_content_approvals from public, anon, authenticated;
grant all on public.feed_content_approvals to service_role;
create index if not exists feed_content_approvals_expiry on public.feed_content_approvals(expires_at);

create or replace function public.feed_content_fingerprint(p_author uuid, p_body text, p_image text, p_poll jsonb, p_preview text)
returns bytea language sql immutable set search_path = public, pg_temp as $$
  select sha256(convert_to(jsonb_build_array(p_author, btrim(coalesce(p_body,'')), p_image, p_poll, p_preview)::text, 'UTF8'));
$$;
revoke all on function public.feed_content_fingerprint(uuid,text,text,jsonb,text) from public, anon, authenticated;

create or replace function public.approve_feed_content(p_author_id uuid, p_body text,
  p_image_paths text[] default '{}', p_poll_options jsonb default null, p_image_previews text[] default '{}')
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Server approval required' using errcode='42501';
  end if;
  if cardinality(p_image_paths)>4 then raise exception 'Too many images'; end if;
  -- Bounded indexed cleanup. No per-viewer/content history is retained here.
  delete from public.feed_content_approvals where (author_id,fingerprint) in
    (select author_id,fingerprint from public.feed_content_approvals where expires_at<now() order by expires_at limit 200);
  insert into public.feed_content_approvals(author_id,fingerprint,image_paths,image_previews,expires_at)
    values(p_author_id,public.feed_content_fingerprint(p_author_id,p_body,p_image_paths[1],p_poll_options,p_image_previews[1]),
      coalesce(p_image_paths,'{}'),coalesce(p_image_previews,'{}'),now()+interval '10 minutes')
    on conflict(author_id,fingerprint) do update set image_paths=excluded.image_paths,image_previews=excluded.image_previews,expires_at=excluded.expires_at;
end;
$$;
revoke all on function public.approve_feed_content(uuid,text,text[],jsonb,text[]) from public, anon, authenticated;
grant execute on function public.approve_feed_content(uuid,text,text[],jsonb,text[]) to service_role;

create or replace function public.enforce_feed_content_approval()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op='UPDATE' and new.author_id is not distinct from old.author_id
    and new.body is not distinct from old.body and new.image_path is not distinct from old.image_path
    and new.image_preview is not distinct from old.image_preview
    and new.poll_options is not distinct from old.poll_options then return new; end if;
  if not exists(select 1 from public.feed_content_approvals a where a.author_id=new.author_id
    and a.fingerprint=public.feed_content_fingerprint(new.author_id,new.body,new.image_path,to_jsonb(new.poll_options),new.image_preview)
    and a.expires_at>now()) then
    raise exception 'Publish through the app to check this content first' using errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_feed_content_approval() from public, anon, authenticated;
drop trigger if exists require_feed_content_approval on public.public_feed_posts;
create trigger require_feed_content_approval before insert or update of author_id,body,image_path,image_preview,poll_options
  on public.public_feed_posts for each row execute function public.enforce_feed_content_approval();

create or replace function public.enforce_feed_gallery_approval()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists(select 1 from public.public_feed_posts p join public.feed_content_approvals a on a.author_id=p.author_id
    and a.fingerprint=public.feed_content_fingerprint(p.author_id,p.body,p.image_path,to_jsonb(p.poll_options),p.image_preview)
    where p.id=new.post_id and a.expires_at>now() and exists(select 1 from unnest(a.image_paths,a.image_previews) as asset(path,preview)
      where asset.path=new.image_path and asset.preview=new.image_preview)) then
    raise exception 'Photo moderation approval required' using errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_feed_gallery_approval() from public, anon, authenticated;
drop trigger if exists require_feed_gallery_approval on public.public_feed_post_photos;
create trigger require_feed_gallery_approval before insert or update of image_path,image_preview,post_id
  on public.public_feed_post_photos for each row execute function public.enforce_feed_gallery_approval();

notify pgrst,'reload schema';
commit;
