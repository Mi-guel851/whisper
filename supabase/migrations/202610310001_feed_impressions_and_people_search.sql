begin;

-- Ledger uniqueness makes retries idempotent. Guest writes remain service-only.
create table if not exists public.public_feed_post_views (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(), primary key (post_id, viewer_id)
);
create table if not exists public.public_feed_post_guest_views (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  visitor_key text not null,
  created_at timestamptz not null default now(), primary key (post_id, visitor_key)
);
alter table public.public_feed_post_views enable row level security;
alter table public.public_feed_post_guest_views enable row level security;
grant select, insert on public.public_feed_post_views to service_role;
grant select, insert on public.public_feed_post_guest_views to service_role;

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'sync_public_feed_view_count'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.sync_public_feed_view_count()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.public_feed_posts set view_count = coalesce(view_count, 0) + 1 where id = new.post_id;
    return new;
  end if;
  update public.public_feed_posts set view_count = greatest(0, coalesce(view_count, 0) - 1) where id = old.post_id;
  return old;
end $$;
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'sync_public_feed_guest_view_count'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.sync_public_feed_guest_view_count()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.public_feed_posts set view_count = coalesce(view_count, 0) + 1 where id = new.post_id;
    return new;
  end if;
  update public.public_feed_posts set view_count = greatest(0, coalesce(view_count, 0) - 1) where id = old.post_id;
  return old;
end $$;
drop trigger if exists public_feed_view_count_trigger on public.public_feed_post_views;
create trigger public_feed_view_count_trigger after insert or delete on public.public_feed_post_views
for each row execute function public.sync_public_feed_view_count();
drop trigger if exists public_feed_guest_view_count_trigger on public.public_feed_post_guest_views;
create trigger public_feed_guest_view_count_trigger after insert or delete on public.public_feed_post_guest_views
for each row execute function public.sync_public_feed_guest_view_count();

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'record_public_feed_impressions'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.record_public_feed_impressions(post_ids uuid[])
returns table(post_id uuid, view_count integer)
language plpgsql security definer set search_path = public as $$
declare viewer uuid := auth.uid(); batch uuid[];
begin
  if viewer is null then return; end if;
  select array_agg(distinct candidate) into batch from (select unnest(post_ids) as candidate limit 200) requested;
  insert into public.public_feed_post_views(post_id, viewer_id)
  select p.id, viewer from public.public_feed_posts p
  where p.id = any(batch) and p.expires_at > now() and p.hidden = false and p.author_id <> viewer
    and not exists (select 1 from public.blocked_users b where
      (b.user_id = viewer and b.blocked_user_id = p.author_id) or (b.blocked_user_id = viewer and b.user_id = p.author_id))
    and not exists (select 1 from public.public_feed_reports report where report.reporter_id = viewer and report.post_id = p.id)
  on conflict (post_id, viewer_id) do nothing;
  return query select p.id, p.view_count from public.public_feed_posts p
  where p.id = any(batch) and exists (select 1 from public.public_feed_post_views v where v.post_id = p.id and v.viewer_id = viewer);
end $$;
revoke all on function public.record_public_feed_impressions(uuid[]) from public, anon;
grant execute on function public.record_public_feed_impressions(uuid[]) to authenticated;

-- Preserve historical totals; restore counts that have fallen behind either ledger.
lock table public.public_feed_post_views, public.public_feed_post_guest_views in share row exclusive mode;
with recorded as (
  select post_id, count(*) as total from (
    select post_id from public.public_feed_post_views
    union all select post_id from public.public_feed_post_guest_views
  ) all_views group by post_id
)
update public.public_feed_posts p set view_count = greatest(coalesce(p.view_count, 0), recorded.total)
from recorded where p.id = recorded.post_id;

-- Anonymous-name search never returns private display names, usernames or avatars.
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
do $$ declare ext_schema text; begin
  select n.nspname into ext_schema from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm';
  execute format('create index if not exists profiles_anon_name_search_idx on public.profiles using gin (lower(anon_name) %I.gin_trgm_ops)', ext_schema);
end $$;

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'search_anonymous_people'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.search_anonymous_people(p_query text, p_offset integer default 0, p_limit integer default 50)
returns table(id uuid, anon_name text)
language sql stable security definer set search_path = public as $$
  select p.id, p.anon_name::text from public.profiles p
  where auth.uid() is not null
    and length(btrim(p_query)) between 1 and 100
    and lower(p.anon_name) like '%' || replace(replace(replace(lower(btrim(p_query)), chr(92), chr(92)||chr(92)), '%', chr(92)||'%'), '_', chr(92)||'_') || '%'
    and not exists (select 1 from public.blocked_users b where
      (b.user_id = auth.uid() and b.blocked_user_id = p.id) or
      (b.blocked_user_id = auth.uid() and b.user_id = p.id))
  order by case when lower(p.anon_name) = lower(btrim(p_query)) then 0
    when strpos(lower(p.anon_name), lower(btrim(p_query))) = 1 then 1 else 2 end,
    lower(p.anon_name), p.id
  limit least(greatest(p_limit, 1), 50) offset least(greatest(p_offset, 0), 10000);
$$;
revoke all on function public.search_anonymous_people(text, integer, integer) from public, anon;
grant execute on function public.search_anonymous_people(text, integer, integer) to authenticated;
commit;
