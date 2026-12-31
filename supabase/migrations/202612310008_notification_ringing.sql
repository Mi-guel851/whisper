-- ============================================================================
-- 202612310008_notification_ringing.sql
--
-- Every channel rings, and no channel leaks who caused it.
--
-- APPLY ORDER: after 202612310007 (official account + like notifications).
-- 007 already widened the notifications type CHECK for the types written
-- here ('repost', 'quote', 'mention') and re-included
-- 'friend_request_accepted' (202612020001 writes it; an earlier draft of
-- 007 omitted it, which would have silently killed accept alerts).
-- Section 2 re-asserts the same set so this file is safe on a database
-- where 007's constraint was left dropped over legacy rows.
--
-- PREFERENCE SEMANTICS (the decision, applied uniformly below)
--   * Social channels (like, repost, quote, mention, reply, friend-post):
--     the category preference gates the notification ROW. Opting out
--     means no bell entry, no badge, no push. `push_notifications` does
--     NOT gate these rows; it is the push layer's switch.
--   * Core channels (DM, whisper, incoming/missed call, verification,
--     coins): the row is always written — it is the record the inbox,
--     badge and history read. The category preference
--     (notify_messages / notify_whispers / notify_verification, and the
--     existing notify_calls / notify_coin_transfers) gates PUSH only,
--     enforced in notify-on-notification. One inherited exception:
--     missed-call rows keep end_call_log's long-standing row gate
--     (global + notify_calls); section 9 makes the trigger writer match
--     it instead of bypassing it.
--   * All preference columns are nullable booleans; null = opted in,
--     matching notify_likes / notify_replies.
--
-- IDENTITY RULE for feed events: recipient metadata NEVER carries the
-- actor's id (no author_id / sender_id), whatever the post's anonymity.
-- Copy is anonymous-style ("Someone ..."). The edge push layer likewise
-- derives no actor avatar for feed routes. DM/call/friend-request rows
-- keep their counterpart id: those are addressed conversations, not
-- anonymous feed events.
--
-- WHAT THIS ADDS / FIXES
--   1. Preference columns: notify_reposts, notify_quotes,
--      notify_mentions, notify_messages, notify_whispers,
--      notify_verification.
--   2. Type CHECK re-asserted with the full set.
--   3. Repost notifications (+ un-repost purge + 1h cooldown ledger).
--   4. Quote notifications (quoted author).
--   5. Mention notifications (@username in a post/reply, cap 5).
--   6. Reply writer: actor id stripped, row gated on notify_replies
--      only, exception-guarded, route opens the thread root.
--   7. Friend-post writer: actor id stripped; row recipients gated on
--      notify_feed_posts only, push recipients additionally on
--      push_notifications; batched payload carries post_id and each
--      recipient's notification_id so Mark-as-read and tap-to-post work.
--   8. Whisper writer: exception-guarded, on-conflict-do-nothing, route
--      + whisper_id/message_id for the deep link. (Lock-screen body
--      redaction is the edge function's job.)
--   9. Missed-call trigger: global + notify_calls row gate, matching
--      end_call_log; exception-guarded; missed_call route metadata.
--  10. Coin credits: one trigger on the coin_transactions ledger —
--      the single choke point every grant / purchase / daily-reward
--      credit already writes through. transfer_in is excluded (the
--      coin_transfers writer already notifies); spend/refund excluded.
--  11. Legacy Creator Console removed from the database:
--      create_whisper_creator_post / is_whisper_creator /
--      whisper_creator_emails / author-role guard + insert policy are
--      dropped; profile_feed_page / profile_posts_for no longer exclude
--      author_role='whisper_creator'; legacy creator rows are converted
--      to anonymous user posts (is_anonymous=true, whisper_link=null,
--      author_role='user') so content survives without exposing the
--      operator handle that whisper_link='/u/<operator>' carried. The
--      author_role column and its readers stay (a later migration may
--      drop the column once no client reads it).
--
-- Every writer is exception-guarded: a notification is a side effect and
-- must never roll back the like/repost/post/whisper/call/credit that
-- caused it. Re-runnable throughout.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Preference columns (null = opted in).
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists notify_reposts boolean;
alter table public.profiles add column if not exists notify_quotes boolean;
alter table public.profiles add column if not exists notify_mentions boolean;
alter table public.profiles add column if not exists notify_messages boolean;
alter table public.profiles add column if not exists notify_whispers boolean;
alter table public.profiles add column if not exists notify_verification boolean;

comment on column public.profiles.notify_reposts is
  'false = no repost notification rows; null/true = receive.';
comment on column public.profiles.notify_quotes is
  'false = no quote notification rows; null/true = receive.';
comment on column public.profiles.notify_mentions is
  'false = no mention notification rows; null/true = receive.';
comment on column public.profiles.notify_messages is
  'false = DM rows still written, push suppressed; null/true = push.';
comment on column public.profiles.notify_whispers is
  'false = whisper rows still written, push suppressed; null/true = push.';
comment on column public.profiles.notify_verification is
  'false = verification rows still written, push suppressed; null/true = push.';

-- Per-column grants, mirroring notify_likes (202612310007): authenticated
-- may read/write its own row (profiles RLS scopes the row); anon nothing.
grant select (notify_reposts, notify_quotes, notify_mentions,
              notify_messages, notify_whispers, notify_verification)
  on table public.profiles to authenticated;
grant insert (notify_reposts, notify_quotes, notify_mentions,
              notify_messages, notify_whispers, notify_verification)
  on table public.profiles to authenticated;
grant update (notify_reposts, notify_quotes, notify_mentions,
              notify_messages, notify_whispers, notify_verification)
  on table public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Notification types: the full set, re-asserted.
--    Same discovery pattern as 007: any CHECK mentioning friend_request
--    is the type constraint. If legacy rows fall outside the set the
--    constraint is left off with a notice rather than failing.
-- ---------------------------------------------------------------------------
do $$
declare c record;
begin
  for c in
    select con.conname
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace nsp on nsp.oid = rel.relnamespace
     where nsp.nspname = 'public'
       and rel.relname = 'notifications'
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) ilike '%friend_request%'
  loop
    execute format('alter table public.notifications drop constraint %I', c.conname);
  end loop;
  if not exists (
    select 1 from public.notifications
     where not (type in ('message', 'friend_request', 'friend_request_accepted',
                         'public_feed', 'whisper', 'reply', 'coin_transfer',
                         'call', 'verification', 'like', 'repost', 'quote',
                         'mention'))
  ) then
    alter table public.notifications add constraint notifications_type_check
      check (type in ('message', 'friend_request', 'friend_request_accepted',
                      'public_feed', 'whisper', 'reply', 'coin_transfer',
                      'call', 'verification', 'like', 'repost', 'quote',
                      'mention'));
  else
    raise notice 'catch-up: notifications_type_check left dropped - existing rows predate its value set';
  end if;
end $$;

-- Dedupe index re-asserted fallback-safely (as in 007).
do $$
begin
  create unique index if not exists notifications_user_type_source_uniq
    on public.notifications (user_id, type, source_id)
    where source_id is not null;
exception when others then
  raise warning 'notifications_user_type_source_uniq not created: %', sqlerrm;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Repost notifications.
--
-- Modelled on the like writer (007): one row per (post, reposter),
-- anonymous copy, metadata.type='feed' + route to the post, unread row
-- purged on un-repost, one-hour cooldown ledger so un-repost/repost
-- cycling cannot re-ring. The ledger is generic (kind) so future
-- toggle-style channels share it instead of growing a table each.
-- ---------------------------------------------------------------------------
create table if not exists public.feed_notification_cooldowns (
  kind text not null,
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  actor_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  last_notified_at timestamptz not null default now(),
  primary key (kind, post_id, actor_id)
);
create index if not exists feed_notification_cooldowns_recipient_idx
  on public.feed_notification_cooldowns (recipient_id, last_notified_at);
comment on table public.feed_notification_cooldowns is
  'Internal one-hour re-toggle cooldown ledger for feed notifications (repost). No client access.';
alter table public.feed_notification_cooldowns enable row level security;
revoke all on table public.feed_notification_cooldowns
  from public, anon, authenticated;
grant all on table public.feed_notification_cooldowns to service_role;

create or replace function public.notify_feed_repost()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_author uuid;
  v_body text;
  v_source uuid;
  v_notification uuid;
begin
  begin
    select p.author_id, p.body into v_author, v_body
      from public.public_feed_posts p
     where p.id = new.post_id;
    if v_author is null or v_author = new.user_id then
      return new;
    end if;
    if exists (
          select 1 from public.blocked_users b
           where (b.user_id = new.user_id and b.blocked_user_id = v_author)
              or (b.user_id = v_author and b.blocked_user_id = new.user_id)
        )
       or public.user_is_banned(new.user_id)
       or public.user_is_banned(v_author)
    then
      return new;
    end if;
    if exists (select 1 from public.profiles p
                where p.id = v_author
                  and p.notify_reposts is not distinct from false) then
      return new;
    end if;
    if exists (select 1 from public.feed_notification_cooldowns c
                where c.kind = 'repost'
                  and c.post_id = new.post_id
                  and c.actor_id = new.user_id
                  and c.last_notified_at > now() - interval '1 hour') then
      return new;
    end if;

    v_source := md5('repost:' || new.post_id::text || ':' || new.user_id::text)::uuid;
    insert into public.notifications (user_id, type, title, body, source_id, metadata)
    values (
      v_author,
      'repost',
      'Someone reposted your whisper',
      left(v_body, 120),
      v_source,
      jsonb_build_object(
        'post_id', new.post_id,
        'postId', new.post_id::text,
        'type', 'feed',
        'route', '/public-feed?post=' || new.post_id::text
      )
    )
    on conflict do nothing
    returning id into v_notification;

    if v_notification is not null then
      delete from public.feed_notification_cooldowns
       where recipient_id = v_author
         and last_notified_at <= now() - interval '1 hour';
      insert into public.feed_notification_cooldowns
        (kind, post_id, actor_id, recipient_id, last_notified_at)
      values ('repost', new.post_id, new.user_id, v_author, now())
      on conflict (kind, post_id, actor_id) do update
        set recipient_id = excluded.recipient_id,
            last_notified_at = excluded.last_notified_at;
    end if;
  exception when others then
    null;
  end;
  return new;
end;
$$;
revoke all on function public.notify_feed_repost() from public, anon, authenticated;

drop trigger if exists feed_repost_notification_trigger on public.public_feed_reposts;
create trigger feed_repost_notification_trigger
  after insert on public.public_feed_reposts
  for each row execute function public.notify_feed_repost();

create or replace function public.purge_feed_repost_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    delete from public.notifications n
     where n.type = 'repost'
       and n.source_id = md5('repost:' || old.post_id::text || ':' || old.user_id::text)::uuid
       and not n.is_read;
  exception when others then
    null;
  end;
  return old;
end;
$$;
revoke all on function public.purge_feed_repost_notification()
  from public, anon, authenticated;

drop trigger if exists feed_repost_notification_purge_trigger on public.public_feed_reposts;
create trigger feed_repost_notification_purge_trigger
  after delete on public.public_feed_reposts
  for each row execute function public.purge_feed_repost_notification();

-- ---------------------------------------------------------------------------
-- 4. Quote notifications: a root post embedding yours tells you.
--    source_id is the quoting post, so one row per quote however the
--    insert is retried. No cooldown: a quote is a new post, not a
--    toggle; deleting it does not rewrite history (read or unread).
-- ---------------------------------------------------------------------------
create or replace function public.notify_feed_quote()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_author uuid;
begin
  begin
    if new.quote_post_id is null then
      return new;
    end if;
    select p.author_id into v_author
      from public.public_feed_posts p
     where p.id = new.quote_post_id;
    if v_author is null or v_author = new.author_id then
      return new;
    end if;
    if exists (
          select 1 from public.blocked_users b
           where (b.user_id = new.author_id and b.blocked_user_id = v_author)
              or (b.user_id = v_author and b.blocked_user_id = new.author_id)
        )
       or public.user_is_banned(new.author_id)
       or public.user_is_banned(v_author)
    then
      return new;
    end if;
    if exists (select 1 from public.profiles p
                where p.id = v_author
                  and p.notify_quotes is not distinct from false) then
      return new;
    end if;

    insert into public.notifications (user_id, type, title, body, source_id, metadata)
    values (
      v_author,
      'quote',
      'Someone quoted your whisper',
      left(new.body, 120),
      new.id,
      jsonb_build_object(
        'post_id', new.id,
        'postId', new.id::text,
        'quoted_post_id', new.quote_post_id,
        'type', 'feed',
        'route', '/public-feed?post=' || new.id::text
      )
    )
    on conflict do nothing;
  exception when others then
    null;
  end;
  return new;
end;
$$;
revoke all on function public.notify_feed_quote() from public, anon, authenticated;

drop trigger if exists feed_quote_notification_trigger on public.public_feed_posts;
create trigger feed_quote_notification_trigger
  after insert on public.public_feed_posts
  for each row execute function public.notify_feed_quote();

-- ---------------------------------------------------------------------------
-- 5. Mention notifications: @username in a post or reply.
--
-- Only an exact public username resolves — a mention names a public
-- handle that is already visible in the post body, so notifying its
-- owner reveals nothing new; the author's identity is never included,
-- anonymous or not. Distinct handles only, capped at 5 per post so a
-- mention-spam post cannot fan out. Self/blocked/banned/opted-out
-- recipients are skipped. source_id is the mentioning post (one row
-- per recipient per post via the dedupe index).
-- ---------------------------------------------------------------------------
create or replace function public.notify_feed_mention()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_root_id uuid;
begin
  begin
    if new.body is null or position('@' in new.body) = 0 then
      return new;
    end if;
    if public.user_is_banned(new.author_id) then
      return new;
    end if;
    v_root_id := coalesce(new.parent_post_id, new.id);

    insert into public.notifications (user_id, type, title, body, source_id, metadata)
    select
      p.id,
      'mention',
      'Someone mentioned you',
      left(new.body, 120),
      new.id,
      jsonb_build_object(
        'post_id', v_root_id,
        'postId', v_root_id::text,
        'mention_post_id', new.id,
        'type', 'feed',
        'route', '/public-feed?post=' || v_root_id::text
      )
    from (
      select distinct lower(m[1]) as handle
        from regexp_matches(new.body, '@([a-zA-Z0-9_.]{3,24})', 'g') as m
       limit 20
    ) handles
    join public.profiles p on lower(p.username) = handles.handle
    where p.id <> new.author_id
      and p.notify_mentions is distinct from false
      and not public.user_is_banned(p.id)
      and not exists (
        select 1 from public.blocked_users b
         where (b.user_id = new.author_id and b.blocked_user_id = p.id)
            or (b.user_id = p.id and b.blocked_user_id = new.author_id)
      )
    order by p.id
    limit 5
    on conflict do nothing;
  exception when others then
    null;
  end;
  return new;
end;
$$;
revoke all on function public.notify_feed_mention() from public, anon, authenticated;

drop trigger if exists feed_mention_notification_trigger on public.public_feed_posts;
create trigger feed_mention_notification_trigger
  after insert on public.public_feed_posts
  for each row execute function public.notify_feed_mention();

-- ---------------------------------------------------------------------------
-- 6. Reply writer, hardened: no actor id in metadata, row gated on
--    notify_replies only (push_notifications is the push layer's gate),
--    exception-guarded so a reply can never fail on its notification.
--    Recipient/targeting rules unchanged from 202611220002.
-- ---------------------------------------------------------------------------
create or replace function public.notify_feed_reply()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parent_author uuid;
  v_root_id uuid;
begin
  begin
    if new.parent_post_id is null then
      return new;
    end if;
    select p.author_id, coalesce(p.parent_post_id, p.id)
      into v_parent_author, v_root_id
      from public.public_feed_posts p
     where p.id = new.parent_post_id;
    if v_parent_author is null or v_parent_author = new.author_id then
      return new;
    end if;
    if exists (
          select 1 from public.blocked_users b
           where (b.user_id = new.author_id and b.blocked_user_id = v_parent_author)
              or (b.user_id = v_parent_author and b.blocked_user_id = new.author_id)
        )
       or public.user_is_banned(new.author_id)
       or public.user_is_banned(v_parent_author)
    then
      return new;
    end if;
    if exists (select 1 from public.profiles p
                where p.id = v_parent_author
                  and p.notify_replies is not distinct from false) then
      return new;
    end if;

    insert into public.notifications (user_id, type, title, body, source_id, metadata)
    values (
      v_parent_author,
      'reply',
      'Someone replied to your whisper 💬',
      left(new.body, 120),
      new.id,
      jsonb_build_object(
        'post_id', v_root_id,
        'postId', v_root_id::text,
        'reply_id', new.id,
        'type', 'feed',
        'route', '/public-feed?post=' || v_root_id::text
      )
    )
    on conflict do nothing;
  exception when others then
    null;
  end;
  return new;
end;
$$;
revoke all on function public.notify_feed_reply() from public, anon, authenticated;

drop trigger if exists feed_reply_notification_trigger on public.public_feed_posts;
create trigger feed_reply_notification_trigger
  after insert on public.public_feed_posts
  for each row execute function public.notify_feed_reply();

-- ---------------------------------------------------------------------------
-- 7. Friend-post writer, hardened.
--
-- Audience rules unchanged from 202609100007 (accepted friends either
-- direction, no self/blocked/banned). Changes:
--   * metadata and the batched payload carry NO author identity, for
--     anonymous and non-anonymous posts alike;
--   * row recipients are gated on notify_feed_posts only; the push
--     subset additionally honours push_notifications, so aligning the
--     row semantics cannot push to someone who switched push off;
--   * metadata carries post_id alongside postId and the route opens
--     the post itself;
--   * the batched payload carries each recipient's notification_id
--     (notifications: [{user_id, notification_id}]) so the push's
--     Mark-as-read pill can stamp the right row; the legacy
--     `recipients` array is kept for an older deployed edge function;
--   * exception-guarded: posting can never fail on its fan-out.
-- ---------------------------------------------------------------------------
create or replace function public.notify_new_public_feed_post()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows jsonb;
  v_chunk jsonb;
  v_offset integer := 0;
  v_total integer;
  v_chunk_size constant integer := 200;
begin
  begin
    if new.parent_post_id is not null then
      return new;
    end if;
    if public.user_is_banned(new.author_id) then
      return new;
    end if;

    -- The bell (feed tab badge), category-gated only.
    insert into public.public_feed_notifications (post_id, user_id)
    select new.id, p.id
      from public.profiles p
     where p.id <> new.author_id
       and exists (
             select 1 from public.friends f
              where (f.user_id = new.author_id and f.friend_id = p.id)
                 or (f.user_id = p.id and f.friend_id = new.author_id)
           )
       and not exists (
             select 1 from public.blocked_users b
              where (b.user_id = new.author_id and b.blocked_user_id = p.id)
                 or (b.user_id = p.id and b.blocked_user_id = new.author_id)
           )
       and not public.user_is_banned(p.id)
       and p.notify_feed_posts is distinct from false
    on conflict (post_id, user_id) do nothing;

    -- The in-app rows; capture id+recipient+push-eligibility for the
    -- batched push. Rows that already existed (retry) are not returned
    -- and are not re-pushed — the first insert owned the push.
    with inserted as (
      insert into public.notifications (user_id, type, title, body, source_id, metadata)
      select
        p.id,
        'public_feed',
        'New post from a friend',
        left(new.body, 120),
        new.id,
        jsonb_build_object(
          'post_id', new.id,
          'postId', new.id::text,
          'type', 'feed',
          'route', '/public-feed?post=' || new.id::text
        )
      from public.profiles p
      where p.id <> new.author_id
        and exists (
              select 1 from public.friends f
               where (f.user_id = new.author_id and f.friend_id = p.id)
                  or (f.user_id = p.id and f.friend_id = new.author_id)
            )
        and not exists (
              select 1 from public.blocked_users b
               where (b.user_id = new.author_id and b.blocked_user_id = p.id)
                  or (b.user_id = p.id and b.blocked_user_id = new.author_id)
            )
        and not public.user_is_banned(p.id)
        and p.notify_feed_posts is distinct from false
      on conflict do nothing
      returning id, user_id
    )
    select coalesce(jsonb_agg(
             jsonb_build_object('user_id', i.user_id, 'notification_id', i.id)
             order by i.user_id), '[]'::jsonb)
      into v_rows
      from inserted i
      join public.profiles p on p.id = i.user_id
     where p.push_notifications is distinct from false;

    v_total := jsonb_array_length(v_rows);
    while v_offset < v_total loop
      select coalesce(jsonb_agg(elem), '[]'::jsonb) into v_chunk
        from jsonb_array_elements(v_rows)
             with ordinality as t(elem, ord)
       where t.ord > v_offset and t.ord <= v_offset + v_chunk_size;
      v_offset := v_offset + v_chunk_size;
      continue when jsonb_array_length(v_chunk) = 0;

      perform public.post_to_edge_function(
        'notify-new-feed-post',
        jsonb_build_object(
          'type', 'INSERT',
          'table', 'public_feed_posts',
          'post_id', new.id,
          'preview', left(new.body, 120),
          'recipients', (select coalesce(jsonb_agg(e -> 'user_id'), '[]'::jsonb)
                           from jsonb_array_elements(v_chunk) e),
          'notifications', v_chunk
        )
      );
    end loop;
  exception when others then
    null;
  end;
  return new;
end;
$$;
revoke all on function public.notify_new_public_feed_post()
  from public, anon, authenticated;

-- Canonical trigger name since 202608050001; drop/create so exactly
-- one friend-post writer is attached.
drop trigger if exists notify_new_public_feed_post_trigger on public.public_feed_posts;
drop trigger if exists public_feed_notification_trigger on public.public_feed_posts;
create trigger public_feed_notification_trigger
  after insert on public.public_feed_posts
  for each row execute function public.notify_new_public_feed_post();

-- ---------------------------------------------------------------------------
-- 8. Whisper writer, hardened. Row always written (core channel);
--    notify_whispers gates push in the edge function. The body excerpt
--    stays in the in-app row; the lock-screen push is redacted there.
-- ---------------------------------------------------------------------------
create or replace function public.notify_new_whisper_record()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if new.recipient_id is null then
      return new;
    end if;
    insert into public.notifications (user_id, type, title, body, source_id, metadata)
    values (
      new.recipient_id,
      'message',
      'New Anonymous Whisper 👻',
      coalesce(left(new.message, 120), 'Sent you a photo'),
      new.id,
      jsonb_build_object(
        'message_id', new.id,
        'whisper_id', new.id,
        'type', 'whisper',
        'route', '/notifications?whisperId=' || new.id::text
      )
    )
    on conflict do nothing;
  exception when others then
    null;
  end;
  return new;
end;
$$;
revoke all on function public.notify_new_whisper_record()
  from public, anon, authenticated;

-- Trigger wiring already exists (whisper_notification_record_trigger);
-- re-assert it so a partly-migrated database still rings.
do $$
begin
  if to_regclass('public.messages') is not null then
    drop trigger if exists whisper_notification_record_trigger on public.messages;
    create trigger whisper_notification_record_trigger
      after insert on public.messages
      for each row execute function public.notify_new_whisper_record();
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 9. Missed-call trigger: same row gate as end_call_log (global +
--    notify_calls), exception-guarded, route metadata stamped here
--    (the 202610140001 tagger remains as a backstop for other writers).
-- ---------------------------------------------------------------------------
create or replace function public.notify_missed_call()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_was_missed boolean := false;
begin
  begin
    if tg_op = 'UPDATE' then
      v_was_missed := coalesce(old.missed, false);
    end if;
    if new.missed and not v_was_missed then
      insert into public.notifications (user_id, type, title, body, source_id, metadata)
      select
        new.callee_id,
        'message',
        'Missed Voice Call 📞',
        'An anonymous friend called you while you were away.',
        new.id,
        jsonb_build_object(
          'conversation_id', new.conversation_id,
          'conversationId', new.conversation_id,
          'caller_id', new.caller_id,
          'call_id', new.call_id,
          'type', 'missed_call',
          'route', '/chat/' || new.conversation_id::text
        )
      from public.profiles p
      where p.id = new.callee_id
        and p.push_notifications is distinct from false
        and p.notify_calls is distinct from false
      on conflict do nothing;
    end if;
  exception when others then
    null;
  end;
  return new;
end;
$$;
revoke all on function public.notify_missed_call() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.call_logs') is not null then
    drop trigger if exists call_log_missed_notification on public.call_logs;
    create trigger call_log_missed_notification
      after insert or update of missed on public.call_logs
      for each row execute function public.notify_missed_call();
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 10. Coin credits.
--
-- coin_transactions is the single ledger every credit already writes:
-- admin grants ('grant'), verified purchases ('purchase', via
-- coin_credit_once / credit_verified_payment / fulfill_coin_purchase)
-- and daily/streak rewards ('reward'). One trigger there covers all
-- three with no writer-by-writer patching. Excluded on purpose:
-- 'transfer_in' (notify_coin_transfer_received already rings),
-- 'spend'/'refund' (not credits the user asked to be told about;
-- admin deductions land as negative 'spend'). Amount must be positive.
-- Row always written (core); notify_coin_transfers + push_notifications
-- gate the push in the edge function. Copy carries the amount only —
-- no balance, no reference, no grantor.
-- ---------------------------------------------------------------------------
create or replace function public.notify_coin_credit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if new.transaction_type not in ('grant', 'purchase', 'reward')
       or coalesce(new.amount, 0) <= 0 then
      return new;
    end if;
    insert into public.notifications (user_id, type, title, body, source_id, metadata)
    values (
      new.user_id,
      'coin_transfer',
      case new.transaction_type
        when 'purchase' then 'Whisper Coins added ✨'
        when 'reward' then 'Daily reward claimed ✨'
        else 'Whisper Coins received ✨'
      end,
      '+' || new.amount || ' Whisper Coins',
      new.id,
      jsonb_build_object(
        'type', 'coins',
        'amount', new.amount::text,
        'credit_kind', new.transaction_type,
        'route', '/premium'
      )
    )
    on conflict do nothing;
  exception when others then
    null;
  end;
  return new;
end;
$$;
revoke all on function public.notify_coin_credit() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.coin_transactions') is not null then
    drop trigger if exists coin_credit_notification on public.coin_transactions;
    create trigger coin_credit_notification
      after insert on public.coin_transactions
      for each row execute function public.notify_coin_credit();
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 11. Legacy Creator Console removal.
--
-- The console is gone from the clients; this removes its database half.
-- Order matters: the author-role guard trigger refuses author_role
-- changes on UPDATE, so it (and the insert policy that calls
-- is_whisper_creator) must go before legacy rows are converted, and
-- is_whisper_creator / whisper_creator_emails can only drop after
-- every dependent is gone.
--
-- Legacy rows: author_role='whisper_creator' posts were published with
-- whisper_link='/u/<operator username>' and non-anonymous identity.
-- Converting them to plain 'user' rows as-is would keep exposing the
-- operator handle on old announcements. Safest conversion preserving
-- content: author_role='user', is_anonymous=true, whisper_link=null —
-- the post stays, its identity becomes anonymous like any whisper.
-- The author_role column itself and readers that return it stay for
-- back-compat with old clients; only the exclusion filters go.
-- ---------------------------------------------------------------------------
drop trigger if exists guard_public_feed_author_role_trigger
  on public.public_feed_posts;
drop function if exists public.guard_public_feed_author_role();
drop function if exists public.create_whisper_creator_post(text, text, text);

-- Insert policy back to the plain own-post rule (also refuses a client
-- minting a fresh 'whisper_creator' row now that no guard trigger does).
drop policy if exists "Users can create own feed posts" on public.public_feed_posts;
create policy "Users can create own feed posts" on public.public_feed_posts
  for insert
  with check (
    auth.uid() = author_id
    and coalesce(author_role, 'user') = 'user'
  );

-- Convert legacy rows (column-guarded for partly-migrated databases).
do $$
declare
  v_sets text := 'author_role = ''user''';
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and table_name = 'public_feed_posts'
                and column_name = 'is_anonymous') then
    v_sets := v_sets || ', is_anonymous = true';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and table_name = 'public_feed_posts'
                and column_name = 'whisper_link') then
    v_sets := v_sets || ', whisper_link = null';
  end if;
  execute format(
    'update public.public_feed_posts set %s where author_role = ''whisper_creator''',
    v_sets);
end $$;

drop function if exists public.is_whisper_creator(uuid);
drop table if exists public.whisper_creator_emails;

-- Profile readers without the creator exclusion. Bodies are the current
-- ones (202611060001) with only that filter removed.
create or replace function public.profile_feed_page(p_author uuid,p_limit integer default 40,p_offset integer default 0,p_tab text default 'all')
returns setof jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  with entries as (
    select p.id,p.created_at as activity_at,false as is_repost from public.public_feed_posts p
      where auth.uid()=p_author and p.author_id=p_author and public.feed_post_available(p.id)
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
