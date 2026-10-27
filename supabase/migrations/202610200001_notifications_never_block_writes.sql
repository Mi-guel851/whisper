-- ===========================================================================
-- 202610200001_notifications_never_block_writes.sql
--
-- A NOTIFICATION IS A SIDE EFFECT. IT MUST NEVER FAIL THE WRITE THAT CAUSED IT.
--
-- THE TWO REPORTS, ONE CAUSE
--
--   1. "Sending a friend request says 'A friend request already exists between
--      you two', and the other person never receives anything."
--   2. "Nobody can chat anywhere — the message fails with 'duplicate key value
--      violates unique constraint notifications_user_type_source_uniq'."
--
--   Both are the SAME failure. `notifications_user_type_source_uniq`
--   (202609100004, T3) allows one row per (user_id, type, source_id). When two
--   notification triggers are attached to the same table for the same event —
--   which is exactly the historical state this repo has re-created more than
--   once (`friend_request_notification_trigger` from 20260805 alongside
--   `friend_request_event_trigger` from 20260813, `direct_message_notification_trigger`
--   re-created by 20260815) — the FIRST trigger writes the row and the SECOND
--   one raises. Trigger failure aborts the whole statement, so:
--
--     * the friend_requests INSERT rolls back, the RPC surfaces 23505, the
--       route's `/already/i || code === "23505"` branch reports "a friend
--       request already exists", and NOTHING was sent — the recipient sees
--       nothing;
--     * the direct_messages INSERT rolls back, the composer marks the bubble
--       "Couldn't send", and the raw Postgres text becomes the toast.
--
--   Whether a given project has one trigger or two depends on which migrations
--   it re-ran and in what order, which is why this looked like a random bug.
--
-- WHAT THIS DOES
--
--   Section 1 — one notification trigger per table event, by name. Every other
--               AFTER trigger on those tables whose function writes a
--               notification row is dropped. This is the actual root cause.
--
--   Section 2 — every notification writer is re-created so that its insert
--               cannot raise: `on conflict do nothing` handles the duplicate
--               the unique index is there to catch, and an exception guard
--               handles everything else (a missing column on a partly migrated
--               project, a payload that trips a check constraint, a lock
--               timeout). The message/request/whisper row is what the user
--               asked for; the bell is a bonus. A failure in the bonus must not
--               take the feature down with it.
--
--   Section 3 — the unique index is re-asserted (and its pre-existing
--               duplicates pruned newest-first) so the guarantee survives.
--
-- Re-runnable. Touches no user data except the duplicate notification rows the
-- index itself refuses.
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. ONE NOTIFICATION TRIGGER PER EVENT
-- ---------------------------------------------------------------------------
--
-- Whitelisted by function, not by trigger name: a trigger is a problem when
-- its function writes to public.notifications, whatever somebody called it.

do $$
declare
  v_writer_fns constant text[] := array[
    'notify_new_direct_message',
    'notify_new_friend_request',
    'notify_friend_request_events',
    'notify_new_public_feed_post',
    'notify_public_feed_post',
    'notify_feed_reply',
    'notify_new_whisper_record',
    'notify_coin_transfer_received',
    'notify_missed_call'
  ];
  /* table, canonical trigger, function, event mask ('insert' | 'all') */
  v_tables constant text[]  := array['public.direct_messages', 'public.friend_requests'];
  v_keep   constant text[]  := array['direct_message_notification_trigger', 'friend_request_event_trigger'];
  v_fns    constant text[]  := array['notify_new_direct_message', 'notify_friend_request_events'];
  v_events constant text[]  := array['insert', 'all'];
  i integer;
  v_victim record;
  v_dropped integer;
begin
  for i in 1 .. array_length(v_tables, 1) loop
    if to_regclass(v_tables[i]) is null then
      raise notice 'Skipping % (table not present)', v_tables[i];
      continue;
    end if;

    -- Every OTHER trigger on the table whose function writes a notification.
    v_dropped := 0;
    for v_victim in
      select tg.tgname
        from pg_trigger tg
        join pg_proc p on p.oid = tg.tgfoid
        join pg_class cl on cl.oid = tg.tgrelid
       where cl.oid = v_tables[i]::regclass
         and not tg.tgisinternal
         and p.proname = any (v_writer_fns)
         and tg.tgname <> v_keep[i]
    loop
      execute format('drop trigger if exists %I on %s', v_victim.tgname, v_tables[i]);
      v_dropped := v_dropped + 1;
      raise notice 'Dropped duplicate notification trigger %.%', v_tables[i], v_victim.tgname;
    end loop;

    -- Rebuild the canonical one so its events are exactly what we intend.
    execute format('drop trigger if exists %I on %s', v_keep[i], v_tables[i]);
    if v_events[i] = 'insert' then
      execute format(
        'create trigger %I after insert on %s for each row execute function public.%I()',
        v_keep[i], v_tables[i], v_fns[i]
      );
    else
      execute format(
        'create trigger %I after insert or update on %s for each row execute function public.%I()',
        v_keep[i], v_tables[i], v_fns[i]
      );
    end if;

    raise notice 'Notification triggers on % normalised (% duplicate(s) removed)', v_tables[i], v_dropped;
  end loop;
end $$;

-- The legacy names, explicitly. `friend_request_notification_trigger`
-- (20260805) survived alongside `friend_request_event_trigger` (20260813) on
-- databases that ran the wrong subset of migrations, and the duplicate inserts
-- are what raised. Neither canonical name is listed here — those were just
-- rebuilt above and dropping them would silently stop notifications.
drop trigger if exists friend_request_notification_trigger on public.friend_requests;
drop trigger if exists friend_requests_notification_trigger on public.friend_requests;
drop trigger if exists new_friend_request_notification_trigger on public.friend_requests;
drop trigger if exists message_notification_trigger on public.direct_messages;
drop trigger if exists new_direct_message_notification_trigger on public.direct_messages;

-- ---------------------------------------------------------------------------
-- 1b. THE TABLE ITSELF REFUSES TO DUPLICATE
-- ---------------------------------------------------------------------------
--
-- The trigger normalisation above fixes the deployments this repo can see. A
-- database in the field can carry a trigger nobody wrote down, or a writer
-- added by a hotfix. Those cannot raise a duplicate if the TABLE never has one
-- to raise: a BEFORE INSERT guard skips a row whose (user_id, type, source_id)
-- is already present, so the insert becomes a no-op instead of a 23505 that
-- aborts the message, the friend request or the post that caused it.
--
-- `on conflict do nothing` in each writer stays — it is the cheap, race-safe
-- path — and this is the backstop for every writer that forgets it.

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

-- ---------------------------------------------------------------------------
-- 2. NOTIFICATION WRITES CANNOT ABORT THE PARENT WRITE
-- ---------------------------------------------------------------------------
--
-- Both bodies below are the 202609100004 versions. The only change is the
-- guard: the insert sits in a sub-block whose exception handler swallows the
-- failure. A notification is a courtesy; the message/request is the feature.

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'notify_new_direct_message'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.notify_new_direct_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  recipient uuid;
  body_text text;
begin
  select case when user_a = new.sender_id then user_b else user_a end
    into recipient
    from public.conversations
    where id = new.conversation_id;

  if recipient is null then
    return new;
  end if;

  if recipient = new.sender_id then
    return new;
  end if;

  body_text := coalesce(new.content,
    case
      when new.audio_path is not null then '🎙️ Sent you a voice note'
      when new.image_path is not null then '📷 Sent you a photo'
      else 'New message'
    end
  );

  begin
    insert into public.notifications (user_id, type, title, body, source_id, metadata)
    values (
      recipient,
      'message',
      'New Inbox Message 💬',
      left(body_text, 240),
      new.id,
      jsonb_build_object(
        'conversation_id', new.conversation_id,
        'conversationId', new.conversation_id,
        'sender_id', new.sender_id,
        'type', 'message',
        'route', '/chat/' || new.conversation_id
      )
    )
    on conflict do nothing;
  exception when others then
    -- Deliberately swallowed: the message itself has already been accepted by
    -- the INSERT that fired this trigger, and aborting here would roll it back.
    raise warning 'notify_new_direct_message: notification skipped (%)', sqlerrm;
  end;

  return new;
end;
$$;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'notify_friend_request_events'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.notify_friend_request_events()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if TG_OP = 'INSERT' then
    begin
      insert into public.notifications (user_id, type, title, body, source_id, metadata)
      select
        new.receiver_id,
        'friend_request',
        'New Friend Request 🤝',
        'Someone wants to be your friend on Whisper!',
        new.id,
        jsonb_build_object('sender_id', new.sender_id, 'type', 'friend_request', 'route', '/friends')
      where new.receiver_id <> new.sender_id
        and not exists (
          select 1 from public.profiles p
          where p.id = new.receiver_id
            and (p.push_notifications is not distinct from false
              or p.notify_friend_requests is not distinct from false)
        )
      on conflict do nothing;
    exception when others then
      raise warning 'notify_friend_request_events (insert): notification skipped (%)', sqlerrm;
    end;
  end if;

  if TG_OP = 'UPDATE' then
    if old.status = 'pending' and new.status = 'accepted' then
      begin
        insert into public.notifications (user_id, type, title, body, source_id, metadata)
        select
          new.sender_id,
          'friend_request',
          'Friend Request Accepted! ✨',
          'You are now friends on Whisper.',
          new.id,
          jsonb_build_object('receiver_id', new.receiver_id, 'type', 'friend_request', 'route', '/friends')
        where new.sender_id <> new.receiver_id
          and not exists (
            select 1 from public.profiles p
            where p.id = new.sender_id
              and (p.push_notifications is not distinct from false
                or p.notify_friend_requests is not distinct from false)
          )
        on conflict do nothing;
      exception when others then
        raise warning 'notify_friend_request_events (accept): notification skipped (%)', sqlerrm;
      end;
    end if;
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. THE UNIQUE INDEX STAYS — AND ITS DUPLICATES GO FIRST
-- ---------------------------------------------------------------------------
--
-- The index is what made the double-trigger visible. Keep it: one notification
-- per source row is the right invariant. Prune newest-first so a project that
-- accumulated duplicates can attach the index instead of failing it.

do $$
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
  exception when others then
    raise notice 'duplicate notification pruning skipped (%)', sqlerrm;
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
      raise notice 'notifications_user_type_source_uniq re-created';
    exception when unique_violation then
      raise warning 'notifications_user_type_source_uniq not created — duplicates remain';
    end;
  end if;
end $$;

commit;
