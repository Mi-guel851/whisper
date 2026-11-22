-- Keep notification delivery server-owned, including caller-canceled rings.
create or replace function public.end_call_log(p_call_id uuid, p_outcome text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_log public.call_logs;
  v_next text;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if p_call_id is null or p_outcome is null then
    raise exception 'call_id and outcome are required' using errcode = '22023';
  end if;

  select * into v_log from public.call_logs
  where call_id = p_call_id and (caller_id = v_me or callee_id = v_me)
  for update;

  if not found then
    raise exception 'Call not found' using errcode = 'P0002';
  end if;

  v_next := case
    -- The caller ending a call nobody took. `failed` is legal from `ringing`
    -- too: the callee's `answered` write and the caller's give-up are a race,
    -- and the loser of it must still be able to close the row honestly.
    when v_me = v_log.caller_id and v_log.status = 'ringing'
         and p_outcome in ('canceled', 'missed', 'failed') then p_outcome
    -- A call that was picked up. Either participant may end it, as either a
    -- call that happened or a call that never connected.
    when v_log.status = 'answered'
         and p_outcome in ('completed', 'failed') then p_outcome
    -- The callee's own verdict on a ring.
    when v_me = v_log.callee_id and v_log.status = 'ringing'
         and p_outcome in ('answered', 'declined', 'busy', 'failed') then p_outcome
    else null
  end;

  if v_next is null then
    return jsonb_build_object('status', v_log.status, 'ignored', true,
                              'id', v_log.id, 'call_id', v_log.call_id);
  end if;

  -- Admission was authorized atomically by start_call_log. Do NOT recheck
  -- membership/streak on answer or during an active call: expiry must never
  -- disconnect a call that was legitimate when it began. The row lock and
  -- participant check above remain the authority for this transition.

  update public.call_logs
     set status = v_next,
         missed = (v_next in ('missed', 'expired') or (v_next = 'canceled' and v_log.answered_at is null)),
         answered_at = case when v_next = 'answered'
                            then coalesce(answered_at, now())
                            else answered_at end,
         ended_at = case when v_next = 'answered' then ended_at else now() end
   where id = v_log.id;

  -- The ring row retires on EVERY legal transition, not just the answer.
  -- It is what the open app renders the overlay from and what a cold start
  -- looks for (unread 'call' rows inside the window); a call that is over —
  -- answered elsewhere, declined, canceled by the caller, missed, failed,
  -- completed — must never ring again. user_id is the CALLEE, not v_me: the
  -- caller's own hang-up is the event that reads the CALLEE's row. The UPDATE
  -- rides the realtime publication, so the overlay stands down on the same
  -- event (cancelRing) and the cold-start query finds nothing.
  update public.notifications set is_read = true
   where source_id = v_log.id and type = 'call' and user_id = v_log.callee_id;

  if v_next in ('missed', 'expired') or (v_next = 'canceled' and v_log.answered_at is null) then
    -- The chat-visible "missed" for the callee. Title/body deliberately say
    -- nothing sensitive: no caller name, no balance, no message text.
    insert into public.notifications (user_id, type, title, body, source_id, metadata)
    select
      v_log.callee_id,
      'message',
      'Missed Voice Call 📞',
      'An anonymous friend called you while you were away.',
      v_log.id,
      jsonb_build_object(
        'conversation_id', v_log.conversation_id,
        'conversationId', v_log.conversation_id,
        'caller_id', v_log.caller_id,
        'call_id', v_log.call_id,
        'type', 'missed_call',
        'route', '/chat/' || v_log.conversation_id
      )
    from public.profiles p
    where p.id = v_log.callee_id
      and p.push_notifications is distinct from false
      and p.notify_calls is distinct from false
    on conflict do nothing;
  end if;

  /* A call that never connected is NOT a missed call — both people were
     there, and one of them pressed a button. No missed-call row for it; the
     chat timeline carries the entry, and the device banner is retired by the
     cancel below like every other ending. */
  perform public.post_to_edge_function(
    'notify-on-notification',
    jsonb_build_object(
      'action', 'cancel',
      'user_id', v_log.callee_id,
      'call_id', v_log.call_id
    )
  );

  return jsonb_build_object('status', v_next, 'id', v_log.id, 'call_id', v_log.call_id);
end;
$$;
revoke all on function public.end_call_log(uuid,text) from public,anon;
grant execute on function public.end_call_log(uuid,text) to authenticated;

create or replace function public.notify_feed_reply()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_parent_author uuid;
  v_root_id uuid;
begin
  if new.parent_post_id is null then
    return new;
  end if;

  select p.author_id, coalesce(p.parent_post_id, p.id)
    into v_parent_author, v_root_id
  from public.public_feed_posts p
  where p.id = new.parent_post_id;

  if v_parent_author is null then
    return new;
  end if;

  -- Never notify someone about their own action (a reply to your own post).
  if v_parent_author = new.author_id then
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

  insert into public.notifications (user_id, type, title, body, source_id, metadata)
  select
    v_parent_author,
    'reply',
    'Someone replied to your whisper 💬',
    left(new.body, 120),
    new.id,
    jsonb_build_object(
      'author_id', new.author_id,
      'post_id', v_root_id,
      'reply_id', new.id,
      'type', 'feed',
      'postId', v_root_id::text,
      'route', '/public-feed?post=' || v_root_id::text
    )
  where not exists (
      -- recipient preference, checked in the select so one absent reader
      -- cannot abort the trigger
      select 1 from public.profiles p
      where p.id = v_parent_author
        and (p.push_notifications is not distinct from false
          or p.notify_replies is not distinct from false)
  )
  on conflict do nothing;

  return new;
end;
$$;
-- Ensure the canonical reply trigger exists on databases missing the older repair.
drop trigger if exists feed_reply_notification_trigger on public.public_feed_posts;
create trigger feed_reply_notification_trigger after insert on public.public_feed_posts
for each row execute function public.notify_feed_reply();
