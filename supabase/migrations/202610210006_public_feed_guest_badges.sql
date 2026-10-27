-- A shared post is readable without a session. Its author badge must be, too.
-- verified_author_ids(uuid[]) is intentionally restricted to authenticated
-- users because it accepts arbitrary profile ids. This narrower endpoint only
-- answers for authors of currently public, live feed posts; it returns no
-- profile names, private status, media paths or expired/hidden-only accounts.
-- Apply after 202609160001_verification_and_moderation.sql. Re-runnable.

begin;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'public_feed_verified_author_ids'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.public_feed_verified_author_ids(ids uuid[])
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $fn$
  with targets as (
    select distinct uid from unnest(coalesce(ids, '{}'::uuid[])) as uid
    where uid is not null
    limit 200
  )
  select p.id
  from targets t
  join public.profiles p on p.id = t.uid
  where p.is_verified
    and p.verification_expires_at is not null
    and p.verification_expires_at > now()
    and exists (
      select 1 from public.public_feed_posts f
      where f.author_id = p.id
        and not f.hidden
        and f.expires_at > now()
    )
$fn$;

revoke all on function public.public_feed_verified_author_ids(uuid[]) from public;
grant execute on function public.public_feed_verified_author_ids(uuid[])
  to anon, authenticated, service_role;

comment on function public.public_feed_verified_author_ids(uuid[]) is
  'Live moderator-approved badges for authors of publicly visible, unexpired feed posts only. For guest conversation links; no profile or media columns are exposed.';

commit;
