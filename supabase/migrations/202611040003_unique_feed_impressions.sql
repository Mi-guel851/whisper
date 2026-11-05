-- Unique, non-author feed impressions (Web + Native).
--
-- Preserves every security, block, report, expiry, parent-visibility, advisory
-- lock, and nonce-idempotence guarantee from `202611010008_deduplicate_feed_exposures.sql`,
-- while fixing two view-count inflation bugs:
--   1. Re-entering the feed >30s later previously minted another `counted = true`
--      exposure for the same viewer/visitor (`30 seconds` cooldown), incrementing
--      `public_feed_posts.view_count` on every return visit.
--   2. Post authors viewing their own posts previously incremented `view_count`.

begin;

lock table
  public.public_feed_posts,
  public.public_feed_post_views,
  public.public_feed_post_guest_views,
  public.public_feed_impression_events
in share row exclusive mode;

-- 1. Demote historical author self-impressions and duplicate per-actor counted
--    rows (retaining the earliest counted exposure per `(post_id, actor_key)`),
--    and subtract the demoted overcounts from `public_feed_posts.view_count`.
with ranked as (
  select
    e.post_id,
    e.actor_key,
    e.event_id,
    (
      p.author_id is not null
      and e.actor_key = 'u:' || encode(sha256(convert_to(p.author_id::text, 'UTF8')), 'hex')
    ) as is_author,
    row_number() over (
      partition by e.post_id, e.actor_key
      order by e.created_at asc, e.event_id asc
    ) as actor_rank
  from public.public_feed_impression_events e
  join public.public_feed_posts p on p.id = e.post_id
  where e.counted
),
demoted as (
  update public.public_feed_impression_events target
  set counted = false
  from ranked r
  where target.post_id = r.post_id
    and target.actor_key = r.actor_key
    and target.event_id = r.event_id
    and (r.is_author or r.actor_rank > 1)
  returning target.post_id
),
demoted_delta as (
  select post_id, count(*)::integer as removed_count
  from demoted
  group by post_id
)
update public.public_feed_posts p
set view_count = greatest(0, coalesce(p.view_count, 0) - d.removed_count)
from demoted_delta d
where p.id = d.post_id;

-- 2. Enforce at the index level that an actor can have at most one counted
--    impression per post across Web and Native.
create unique index if not exists feed_impression_unique_actor_counted_idx
  on public.public_feed_impression_events (post_id, actor_key)
  where counted;

-- 3. Replace `record_feed_view_events_internal` with lifetime per-actor
--    uniqueness and author self-view exclusion.
do $guard$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'record_feed_view_events_internal'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $guard$;
create or replace function public.record_feed_view_events_internal(p_events jsonb, p_viewer uuid, p_guest uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_event record;
  v_post record;
  v_actor text;
  v_inserted integer;
  v_recorded integer := 0;
  v_accepted uuid[] := '{}';
  v_counted uuid[] := '{}';
  v_counts jsonb;
  v_should_count boolean;
begin
  if p_viewer is null and p_guest is null then
    raise exception 'Viewer required' using errcode = '42501';
  end if;

  v_actor := case
    when p_viewer is not null then 'u:' || encode(sha256(convert_to(p_viewer::text, 'UTF8')), 'hex')
    else 'g:' || p_guest::text
  end;

  for v_event in
    select e."postId" as post_id, e."eventId" as event_id
    from jsonb_to_recordset(p_events) as e("postId" uuid, "eventId" uuid)
    where e."postId" is not null and e."eventId" is not null
    order by e."postId", e."eventId"
    limit 200
  loop
    v_accepted := array_append(v_accepted, v_event.event_id);

    select p.id, p.author_id, p.parent_post_id
    into v_post
    from public.public_feed_posts p
    where p.id = v_event.post_id
      and not coalesce(p.hidden, false)
      and p.expires_at > now();
    if not found then
      continue;
    end if;

    if v_post.parent_post_id is not null and not exists (
      select 1
      from public.public_feed_posts parent
      where parent.id = v_post.parent_post_id
        and not coalesce(parent.hidden, false)
        and parent.expires_at > now()
    ) then
      continue;
    end if;

    if p_viewer is not null and (
      exists (
        select 1
        from public.blocked_users b
        where (b.user_id = p_viewer and b.blocked_user_id = v_post.author_id)
           or (b.blocked_user_id = p_viewer and b.user_id = v_post.author_id)
      )
      or exists (
        select 1
        from public.public_feed_reports r
        where r.reporter_id = p_viewer and r.post_id = v_post.id
      )
    ) then
      continue;
    end if;

    perform pg_advisory_xact_lock(hashtextextended(v_post.id::text, 110108));

    if not exists (
      select 1
      from public.public_feed_impression_events old
      where old.post_id = v_post.id
        and old.event_id = v_event.event_id
    ) then
      v_should_count := (p_viewer is null or v_post.author_id is distinct from p_viewer)
        and not exists (
          select 1
          from public.public_feed_impression_events prev
          where prev.post_id = v_post.id
            and prev.actor_key = v_actor
            and prev.counted
        )
        and (
          p_viewer is null
          or not exists (
            select 1
            from public.public_feed_post_views pv
            where pv.post_id = v_post.id
              and pv.viewer_id = p_viewer
          )
        )
        and (
          p_viewer is not null
          or not exists (
            select 1
            from public.public_feed_post_guest_views gv
            where gv.post_id = v_post.id
              and gv.visitor_key = p_guest::text
          )
        );

      -- Persist suppressed nonces too so a retried nonce after cookie loss or
      -- guest-to-authenticated transition never turns into another impression.
      insert into public.public_feed_impression_events (post_id, event_id, actor_key, is_guest, counted)
      values (v_post.id, v_event.event_id, v_actor, p_viewer is null, v_should_count)
      on conflict do nothing;

      get diagnostics v_inserted = row_count;
      if v_inserted > 0 and v_should_count then
        update public.public_feed_posts target
        set view_count = coalesce(target.view_count, 0) + 1
        where target.id = v_post.id;
        v_recorded := v_recorded + 1;
      end if;
    end if;

    v_counted := array_append(v_counted, v_post.id);
  end loop;

  select coalesce(
    jsonb_agg(jsonb_build_object('post_id', p.id, 'view_count', coalesce(p.view_count, 0))),
    '[]'::jsonb
  )
  into v_counts
  from public.public_feed_posts p
  where p.id = any(v_counted);

  return jsonb_build_object('counts', v_counts, 'accepted', to_jsonb(v_accepted), 'recorded', v_recorded);
end;
$fn$;

revoke all on function public.record_feed_view_events_internal(jsonb, uuid, uuid)
  from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';

commit;
