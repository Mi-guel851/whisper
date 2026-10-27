-- =============================================================================
-- 202610200004_repair_views_and_duplicate_notifications.sql
--
-- TWO REPORTS, ONE HABIT OF CAUSE.
--
--   "analytics still not counting on web or app"
--   "new anonymous whisper notifications are firing twice"
--
-- Both survived a migration that was supposed to fix them, and both survive for
-- the same reason: the earlier fixes were written for the objects this repo can
-- see, and a live project is not that. It has run a different subset of the
-- migrations, in a different order, and it carries triggers from hotfixes that
-- were never committed. So this file repairs the STATE rather than replaying a
-- recipe:
--
--   views     — assert the ledger, the recorder and the counter trigger, and
--               re-derive the counters from the ledger.
--   duplicates — find every trigger that writes a notification by looking at
--               what its function DOES, not at what somebody named it, keep one
--               per table event, then make the table itself refuse a duplicate.
--
-- Nothing here is destructive to user data. The only rows removed are exact
-- duplicates of the same notification, which are the bug being reported.
--
-- Re-runnable: every statement is `if not exists` or guarded.
-- =============================================================================


-- ---------------------------------------------------------------------------
-- 1. VIEWS — the ledger the counts rest on
--
-- Re-asserted, not assumed. `public_feed_posts.view_count` arrives with
-- 202608030001; a project that skipped it has a column-less table and either
-- writer fails at runtime, which looks exactly like "views are 0".
-- ---------------------------------------------------------------------------

create table if not exists public.public_feed_post_views (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, viewer_id)
);

create index if not exists public_feed_post_views_post_idx
  on public.public_feed_post_views (post_id);

alter table public.public_feed_posts
  add column if not exists view_count integer not null default 0;

alter table public.public_feed_post_views enable row level security;

drop policy if exists "Users can view own feed impressions" on public.public_feed_post_views;
create policy "Users can view own feed impressions" on public.public_feed_post_views
  for select using (auth.uid() = viewer_id);


-- ---------------------------------------------------------------------------
-- 2. VIEWS — the recorder, with the guard it must never lose again
--
-- Same body as 202610200003. Repeated here so that applying *this* file alone
-- is enough to make views record: the conflict guard is the whole fix, and it
-- is invisible to a client (both clients batch views and drop the batch on
-- error, so a missing guard reads as "analytics stopped counting").
-- ---------------------------------------------------------------------------

drop function if exists public.record_public_feed_impressions(uuid[]);

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'record_public_feed_impressions'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.record_public_feed_impressions(post_ids uuid[])
returns table (post_id uuid, view_count integer)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  batch uuid[];
begin
  if v_uid is null then return; end if;
  if post_ids is null or array_length(post_ids, 1) is null then return; end if;

  select array_agg(distinct id) into batch from unnest(post_ids) as id;
  if batch is null then return; end if;
  batch := batch[1:200];

  insert into public.public_feed_post_views (post_id, viewer_id)
  select p.id, v_uid
  from public.public_feed_posts p
  where p.id = any(batch)
    and p.expires_at > now()
    and p.author_id <> v_uid
  on conflict (post_id, viewer_id) do nothing;

  return query
  select p.id, p.view_count
  from public.public_feed_posts p
  where p.id = any(batch);
end;
$$;

revoke all on function public.record_public_feed_impressions(uuid[]) from public;
revoke all on function public.record_public_feed_impressions(uuid[]) from anon;
grant execute on function public.record_public_feed_impressions(uuid[]) to authenticated;


-- ---------------------------------------------------------------------------
-- 3. VIEWS — the counter trigger
--
-- A ledger row that nobody folds into `view_count` is the same bug wearing a
-- different hat: the record exists, the number a person reads does not move.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'sync_public_feed_view_count'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.sync_public_feed_view_count()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.public_feed_posts
    set view_count = view_count + 1
    where id = new.post_id;
    return new;
  end if;

  update public.public_feed_posts
  set view_count = greatest(0, view_count - 1)
  where id = old.post_id;
  return old;
end;
$$;

drop trigger if exists public_feed_view_count_trigger on public.public_feed_post_views;
create trigger public_feed_view_count_trigger
after insert or delete on public.public_feed_post_views
for each row execute function public.sync_public_feed_view_count();


-- ---------------------------------------------------------------------------
-- 4. VIEWS — re-derive the numbers the ledger can prove
--
-- Deliberately monotonic. 202610200003 ended by setting every post with no
-- ledger rows back to 0, which is correct on a healthy database and destroys
-- history on a broken one: the ledger is EMPTY precisely when recording was
-- broken, so "no rows" is not evidence of "no views". Only ever raise a
-- counter to what the ledger proves, never lower it.
-- ---------------------------------------------------------------------------

update public.public_feed_posts p
set view_count = v.total
from (
  select post_id, count(*)::integer as total
  from public.public_feed_post_views
  group by post_id
) v
where v.post_id = p.id
  and p.view_count < v.total;


-- ---------------------------------------------------------------------------
-- 5. NOTIFICATIONS — exactly one writer per table event
--
-- The whitelist in 202610200001 matched function NAMES. A live project can
-- carry a writer nobody wrote down (`notify_public_feed_post`, a hotfix name,
-- a copy-pasted variant), and that writer is invisible to a name list — it
-- survives, fires alongside the canonical one, and the person gets the same
-- alert twice.
--
-- This sweep asks the database what each trigger's function actually contains:
-- any function whose source mentions `notifications` is a notification writer,
-- whatever it is called. On the four tables that produce alerts, every such
-- trigger is dropped except the canonical one(s) for that table. Then the
-- canonical triggers are created if they are missing, so the sweep can never
-- end with a table that writes no notification at all.
--
-- `notify_feed_reply` is deliberately kept alongside the new-post trigger: two
-- different events on one table, not two writers for one event. DELETE
-- triggers are never touched — those are the cleanup for a withdrawn request or
-- a deleted post, not a second alert.
-- ---------------------------------------------------------------------------

do $$
declare
  v_table record;
  v_trg record;
  v_dropped integer;
  v_i integer;
  v_spec text;
begin
  for v_table in
    select * from (values
      (1, 'public.public_feed_posts',
          array['public_feed_notification_trigger', 'feed_reply_notification_trigger'],
          array['notify_new_public_feed_post', 'notify_feed_reply'],
          'insert'),
      (2, 'public.direct_messages',
          array['direct_message_notification_trigger'],
          array['notify_new_direct_message'],
          'insert'),
      (3, 'public.messages',
          array['whisper_notification_record_trigger'],
          array['notify_new_whisper_record'],
          'insert'),
      (4, 'public.friend_requests',
          array['friend_request_event_trigger'],
          array['notify_friend_request_events'],
          'insert or update')
    ) as t(ord, tbl, keeps, fns, ev)
    order by t.ord
  loop
    if to_regclass(v_table.tbl) is null then
      raise notice 'Skipping % (table not present)', v_table.tbl;
      continue;
    end if;

    v_dropped := 0;
    for v_trg in
      select tg.tgname
        from pg_trigger tg
        join pg_proc p on p.oid = tg.tgfoid
        join pg_class cl on cl.oid = tg.tgrelid
       where cl.oid = v_table.tbl::regclass
         and not tg.tgisinternal
         and coalesce(p.prosrc, '') ilike '%notifications%'
         /* WRITERS only: AFTER INSERT/UPDATE. A DELETE trigger also mentions
            `notifications` — `friend_request_delete_purge` cleans up the alert
            when the request is withdrawn — and dropping it would leave a stale
            row behind. tgtype bits: 2 = BEFORE, 4 = INSERT, 8 = DELETE,
            16 = UPDATE. */
         and (tg.tgtype & 2) = 0
         and (tg.tgtype & 20) <> 0
         and not (tg.tgname = any (v_table.keeps))
    loop
      execute format('drop trigger if exists %I on %s', v_trg.tgname, v_table.tbl);
      v_dropped := v_dropped + 1;
      raise notice 'Dropped duplicate notification trigger %.%', v_table.tbl, v_trg.tgname;
    end loop;

    -- Put the canonical writer back if it is gone, using whichever function
    -- version this project actually has. Missing function = nothing to attach,
    -- so say so instead of failing the migration.
    for v_i in 1 .. array_length(v_table.keeps, 1) loop
      if not exists (
        select 1
          from pg_trigger tg
          join pg_class cl on cl.oid = tg.tgrelid
         where cl.oid = v_table.tbl::regclass
           and tg.tgname = v_table.keeps[v_i]
      ) and to_regprocedure('public.' || v_table.fns[v_i] || '()') is not null then
        execute format(
          'create trigger %I after %s on %s for each row execute function public.%I()',
          v_table.keeps[v_i], v_table.ev, v_table.tbl, v_table.fns[v_i]
        );
        raise notice 'Re-created missing notification trigger %.%', v_table.tbl, v_table.keeps[v_i];
      end if;
    end loop;

    raise notice 'Notification triggers on % normalised (% duplicate(s) removed)', v_table.tbl, v_dropped;
  end loop;
end $$;

/* The 20260819 broadcast path, explicitly. Its function never mentions
   `notifications` so the sweep above cannot see it, and it re-derived the
   audience as "every profile" inside the edge function — a second push for a
   post whose recipients were already decided by the table trigger. 20260910
   dropped it; a project that ran 20260819 and not 20260910 still has it. */
do $$
declare
  v_trg record;
begin
  if to_regclass('public.public_feed_posts') is null then
    return;
  end if;

  for v_trg in
    select tg.tgname
      from pg_trigger tg
      join pg_proc p on p.oid = tg.tgfoid
      join pg_class cl on cl.oid = tg.tgrelid
     where cl.oid = 'public.public_feed_posts'::regclass
       and not tg.tgisinternal
       and p.proname = 'deliver_feed_post_push'
  loop
    execute format('drop trigger if exists %I on public.public_feed_posts', v_trg.tgname);
    raise notice 'Dropped legacy feed push trigger %', v_trg.tgname;
  end loop;
end $$;

drop trigger if exists deliver_feed_post_push_trigger on public.public_feed_posts;
drop function if exists public.deliver_feed_post_push();


-- ---------------------------------------------------------------------------
-- 6. NOTIFICATIONS — the table refuses to hold two of the same thing
--
-- Order matters and it is the reason this section can fail silently elsewhere:
-- the unique index cannot be created while duplicates exist, and duplicates
-- exist precisely because the trigger sweep had not run yet. Prune first, then
-- index.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'notifications_skip_duplicate'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.notifications_skip_duplicate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.source_id is null then
    return new;
  end if;

  if exists (
    select 1
    from public.notifications n
    where n.user_id = new.user_id
      and n.type = new.type
      and n.source_id = new.source_id
  ) then
    return null;
  end if;

  return new;
end;
$$;

drop trigger if exists notifications_skip_duplicate on public.notifications;
create trigger notifications_skip_duplicate
  before insert on public.notifications
  for each row execute function public.notifications_skip_duplicate();

do $$
declare
  v_pruned integer;
begin
  begin
    delete from public.notifications n
    where n.source_id is not null
      and exists (
        select 1 from public.notifications newer
        where newer.user_id = n.user_id
          and newer.type = n.type
          and newer.source_id = n.source_id
          and (newer.created_at, newer.id) > (n.created_at, n.id)
      );
    get diagnostics v_pruned = row_count;
    raise notice 'Pruned % duplicate notification row(s)', v_pruned;
  exception when others then
    raise warning 'duplicate notification pruning skipped (%)', sqlerrm;
  end;

  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public'
      and tablename = 'notifications'
      and indexname = 'notifications_user_type_source_uniq'
  ) then
    begin
      create unique index notifications_user_type_source_uniq
        on public.notifications (user_id, type, source_id)
        where source_id is not null;
      raise notice 'notifications_user_type_source_uniq created';
    exception when unique_violation then
      raise warning 'notifications_user_type_source_uniq not created — duplicates remain';
    end;
  end if;
end $$;


-- ---------------------------------------------------------------------------
-- 7. Done. What a healthy project looks like afterwards:
--
--   select tgname, proname from pg_trigger t
--     join pg_proc p on p.oid = t.tgfoid
--    where t.tgrelid = 'public.public_feed_posts'::regclass and not t.tgisinternal;
--       → public_feed_notification_trigger + feed_reply_notification_trigger
--         (plus the keyword/moderation triggers), and never two rows writing
--         public.notifications for one insert.
--
--   select count(*) from public.public_feed_post_views;
--       → grows as people scroll, and `public_feed_posts.view_count` matches it.
-- ---------------------------------------------------------------------------
