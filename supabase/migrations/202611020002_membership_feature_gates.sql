-- Feature integration for the membership migration. Existing call lifecycle,
-- busy/ring logic, notifications and legacy earned call unlocks are preserved.
begin;
create or replace function public.start_call_log(
  p_call_id uuid,
  p_conversation_id uuid,
  p_force_clear_stale boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_convo record;
  v_peer uuid;
  v_log public.call_logs;
  v_ring_id uuid;
  v_busy_created boolean;
  -- Beyond this, an 'answered' row is an orphan, not a live call. Ten
  -- minutes is far longer than the ring + connect budget (60s + 25s) and
  -- far shorter than the four hours that used to make a killed device's
  -- owner unreachable. Live calls longer than this stay busy by the
  -- client's own busy signal, not by row age.
  v_live_window interval := interval '10 minutes';
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if p_call_id is null or p_conversation_id is null then
    raise exception 'call_id and conversation_id are required' using errcode = '22023';
  end if;

  select * into v_convo from public.conversations
  where id = p_conversation_id and (user_a = v_me or user_b = v_me);
  if not found then
    raise exception 'Conversation not found' using errcode = 'P0002';
  end if;

  v_peer := case when v_convo.user_a = v_me then v_convo.user_b else v_convo.user_a end;

  if not exists (
    select 1 from public.friends f
    where (f.user_id = v_me and f.friend_id = v_peer)
       or (f.user_id = v_peer and f.friend_id = v_me)
  ) then
    raise exception 'Calls are only available between accepted friends.' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.blocked_users b
    where (b.user_id = v_me and b.blocked_user_id = v_peer)
       or (b.user_id = v_peer and b.blocked_user_id = v_me)
  ) then
    raise exception 'Cannot start a call.' using errcode = '42501';
  end if;

  if public.user_is_banned(v_me) or public.user_is_banned(v_peer) then
    raise exception 'This account cannot place calls.' using errcode = 'WH001';
  end if;

  -- THE STREAK GATE. Checked on the server for every caller on every client:
  -- hiding a button in an app is a hint, this is the rule. WH100 is the
  -- contract both apps recognise, and the message is the wording they show,
  -- so a patched client cannot invent a different story about the refusal.
  if not public.membership_can_call(v_me)
     and not public.conversation_calls_unlocked(p_conversation_id) then
    raise exception 'Voice and video calls are included with Premium and Gold.'
      using errcode = 'WH204';
  end if;

  -- Caller asked to clear stale rings before the busy check (a callee who
  -- tapped the notification and landed on the call screen must not read as
  -- busy to their own next attempt).
  if p_force_clear_stale then
    update public.call_logs cl
       set status = 'canceled',
           ended_at = coalesce(ended_at, now())
     where cl.status = 'ringing'
       and (cl.caller_id = v_me or cl.callee_id = v_me)
       and cl.started_at < now() - interval '30 seconds';
  end if;

  -- Lazy expiry, both parties, both non-terminal statuses. `ringing` past its
  -- window is a dead ring; `answered` past the live window is a call whose
  -- device died without ever reaching end_call_log.
  update public.call_logs cl
     set status = 'expired', ended_at = coalesce(ended_at, now()), missed = true
   where cl.status = 'ringing'
     and cl.started_at < now() - interval '60 seconds'
     and (cl.caller_id = v_me or cl.callee_id = v_me or cl.caller_id = v_peer or cl.callee_id = v_peer);

  update public.call_logs cl
     set status = 'failed', ended_at = coalesce(ended_at, now())
   where cl.status = 'answered'
     and cl.ended_at is null
     and cl.started_at < now() - v_live_window
     and (cl.caller_id = v_me or cl.callee_id = v_me or cl.caller_id = v_peer or cl.callee_id = v_peer);

  -- Busy is a live call, and only a live call.
  if exists (
    select 1 from public.call_logs cl
    where cl.status = 'answered'
      and (cl.caller_id = v_peer or cl.callee_id = v_peer)
      and cl.ended_at is null
      and cl.started_at > now() - v_live_window
  ) then
    -- A busy verdict is still an attempt worth showing in the chat history.
    -- It is terminal immediately (no ring row, no notification, no active-call
    -- lock) and is created atomically with the same server-side busy check.
    insert into public.call_logs (call_id, conversation_id, caller_id, callee_id, status, ended_at)
    values (p_call_id, p_conversation_id, v_me, v_peer, 'busy', now())
    on conflict (call_id) where call_id is not null do nothing;
    v_busy_created := found;

    select * into v_log from public.call_logs where call_id = p_call_id;
    if not found or v_log.caller_id <> v_me then
      raise exception 'Call not found' using errcode = 'P0002';
    end if;
    return jsonb_build_object(
      'status', v_log.status, 'id', v_log.id, 'call_id', v_log.call_id,
      'started_at', v_log.started_at, 'conversation_id', v_log.conversation_id,
      'replayed', not v_busy_created
    );
  end if;

  insert into public.call_logs (call_id, conversation_id, caller_id, callee_id, status)
  values (p_call_id, p_conversation_id, v_me, v_peer, 'ringing')
  on conflict (call_id) where call_id is not null do nothing;

  if not found then
    select * into v_log from public.call_logs where call_id = p_call_id;
    if not found or v_log.caller_id <> v_me then
      raise exception 'Call not found' using errcode = 'P0002';
    end if;
    return jsonb_build_object(
      'status', v_log.status, 'id', v_log.id, 'call_id', v_log.call_id,
      'started_at', v_log.started_at, 'conversation_id', v_log.conversation_id,
      'replayed', true
    );
  end if;

  select * into v_log from public.call_logs where call_id = p_call_id;

  insert into public.notifications (user_id, type, title, body, source_id, metadata)
  select
    v_peer,
    'call',
    'Incoming call 📞',
    'A friend is calling you on Whisper.',
    v_log.id,
    jsonb_build_object(
      'type', 'call',
      'call_id', v_log.call_id,
      'callId', v_log.call_id,
      'conversation_id', v_log.conversation_id,
      'conversationId', v_log.conversation_id,
      'caller_id', v_me,
      'route', '/chat/' || v_log.conversation_id
    )
  from public.profiles p
  where p.id = v_peer
    and p.notify_calls is distinct from false
  on conflict do nothing
  returning id into v_ring_id;

  return jsonb_build_object(
    'status', 'ringing', 'id', v_log.id, 'call_id', v_log.call_id,
    'started_at', v_log.started_at, 'conversation_id', v_log.conversation_id,
    'callee_id', v_peer,
    'alerted', v_ring_id is not null
  );
end;
$$;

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
         missed = (v_next in ('missed', 'expired')),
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

  if v_next in ('missed', 'expired') then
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
        'type', 'message',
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
revoke all on function public.start_call_log(uuid,uuid,boolean) from public,anon;
grant execute on function public.start_call_log(uuid,uuid,boolean) to authenticated;
revoke all on function public.end_call_log(uuid,text) from public,anon;
grant execute on function public.end_call_log(uuid,text) to authenticated;

-- Text, voice and stickers are free after permanent chat access. The old
-- 100-message lifetime limit is superseded by monthly NEW-chat allowances.
drop policy if exists "Conversation members can send direct messages" on public.direct_messages;
create policy "Conversation members can send direct messages" on public.direct_messages
for insert with check (
  auth.uid()=sender_id
  and public.membership_can_attempt_chat(conversation_id,sender_id)
  and public.cloudinary_asset_owned_by(media_url,auth.uid())
  and public.cloudinary_asset_owned_by(image_path,auth.uid())
  and char_length(coalesce(content,''))<=500
  and (char_length(trim(coalesce(content,'')))>=1 or media_url is not null or image_path is not null or audio_path is not null)
  and (media_kind is null or media_kind in ('gif','sticker'))
);

-- Keep the legacy RPC surface, but its availability/cost reflect the new plan.
drop function if exists public.whisper_hint_availability(uuid[]);
create function public.whisper_hint_availability(p_message_ids uuid[])
returns table(message_id uuid,can_unlock boolean,unlocked boolean,cost integer)
language sql stable security definer set search_path='' as $$
  select m.id,
    exists(select 1 from public.anonymous_hint_metadata h where h.message_id=m.id
      and (h.country is not null or h.region is not null or h.device is not null or h.browser is not null)),
    exists(select 1 from public.anonymous_sender_reveals r where r.message_id=m.id and r.user_id=auth.uid()),
    case when (public.membership_context(auth.uid())->>'hints')::integer
      <(public.membership_context(auth.uid())->>'hint_limit')::integer then 0
      else (public.membership_config()->>'hint_coin_cost')::integer end
  from public.messages m where m.recipient_id=auth.uid()
    and m.id=any((coalesce(p_message_ids,'{}'::uuid[]))[1:200])
$$;
revoke all on function public.whisper_hint_availability(uuid[]) from public,anon;
grant execute on function public.whisper_hint_availability(uuid[]) to authenticated;

-- Courtesy gate readers now agree with start_call_log: an active Premium/Gold
-- membership OR the previously earned permanent mutual-streak unlock admits a
-- call. Active calls are never re-gated at answer time or on membership expiry.
create or replace function public.conversation_call_eligibility(p_conversation_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare
  v_me uuid := auth.uid();
  v_convo record;
  v_today date := (now() at time zone 'utc')::date;
  v_run integer;
  v_unlocked_at timestamptz;
  v_member boolean;
begin
  if v_me is null then raise exception 'Not authenticated' using errcode='28000'; end if;
  select * into v_convo from public.conversations
   where id=p_conversation_id and (user_a=v_me or user_b=v_me);
  if not found then raise exception 'Conversation not found' using errcode='P0002'; end if;
  select public.conversation_active_mutual_run(p_conversation_id) into v_run;
  select unlocked_at into v_unlocked_at from public.conversation_call_unlocks where conversation_id=p_conversation_id;
  v_member := public.membership_can_call(v_me);
  return jsonb_build_object(
    'conversation_id',p_conversation_id,
    'eligible', v_member or public.conversation_calls_unlocked(p_conversation_id),
    'membership_calls', v_member,
    'required_days',7,'current_run',v_run,'unlocked_at',v_unlocked_at,
    'mutual_today',exists(select 1 from public.conversation_chat_days c
      where c.conversation_id=p_conversation_id and c.chat_day=v_today and c.mutual),
    'day_boundary','UTC'
  );
end $$;
revoke all on function public.conversation_call_eligibility(uuid) from public,anon;
grant execute on function public.conversation_call_eligibility(uuid) to authenticated,service_role;

notify pgrst,'reload schema';
commit;
