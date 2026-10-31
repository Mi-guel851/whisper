begin;

create or replace function public.whisper_live_topic_owner(p_topic text)
returns uuid language plpgsql immutable set search_path = public as $$
begin
  if p_topic !~ '^inbox:[0-9a-fA-F-]{36}$' then return null; end if;
  return split_part(p_topic, ':', 2)::uuid;
exception when invalid_text_representation then return null;
end $$;
revoke all on function public.whisper_live_topic_owner(text) from public, anon;
grant execute on function public.whisper_live_topic_owner(text) to authenticated;

-- Server-only broadcast topics: clients cannot forge committed-message events.
drop policy if exists whisper_inbox_receive on realtime.messages;
create policy whisper_inbox_receive on realtime.messages for select to authenticated
using (extension = 'broadcast' and public.whisper_live_topic_owner(realtime.topic()) = auth.uid());
drop policy if exists whisper_inbox_read_guard on realtime.messages;
create policy whisper_inbox_read_guard on realtime.messages as restrictive for select to authenticated
using (realtime.topic() not like 'inbox:%' or public.whisper_live_topic_owner(realtime.topic()) = auth.uid());
drop policy if exists whisper_inbox_write_guard on realtime.messages;
create policy whisper_inbox_write_guard on realtime.messages as restrictive for insert to authenticated
with check (realtime.topic() not like 'inbox:%');

create or replace function public.whisper_broadcast_direct_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_conversation uuid; v_member uuid;
begin
  v_conversation := case when tg_op = 'DELETE' then old.conversation_id else new.conversation_id end;
  for v_member in select user_a from public.conversations where id = v_conversation
    union select user_b from public.conversations where id = v_conversation
  loop
    begin
      perform realtime.broadcast_changes('inbox:' || v_member::text, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    exception when others then
      -- A realtime outage must not roll back a committed chat message.
      raise warning 'Whisper live broadcast unavailable (%); database-change fallback remains active', sqlstate;
    end;
  end loop;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.whisper_broadcast_direct_message() from public, anon, authenticated;
drop trigger if exists whisper_broadcast_direct_message on public.direct_messages;
create trigger whisper_broadcast_direct_message after insert or update or delete on public.direct_messages
  for each row execute function public.whisper_broadcast_direct_message();

create or replace function public.set_whisper_typing(p_conversation_id uuid, p_typing boolean default false, p_recording boolean default false)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_sender uuid := auth.uid(); v_peer uuid;
begin
  if v_sender is null then return false; end if;
  select case when user_a = v_sender then user_b else user_a end into v_peer
    from public.conversations where id = p_conversation_id and v_sender in (user_a, user_b);
  if v_peer is null or exists(select 1 from public.blocked_users where
    (user_id = v_sender and blocked_user_id = v_peer) or (user_id = v_peer and blocked_user_id = v_sender)) then return false; end if;
  -- Sender identity comes from auth, never from a client-provided payload.
  perform realtime.send(jsonb_build_object('conversation_id', p_conversation_id, 'user_id', v_sender,
    'typing', coalesce(p_typing, false) and not coalesce(p_recording, false),
    'recording', coalesce(p_recording, false), 'sent_at', extract(epoch from clock_timestamp()) * 1000),
    'typing', 'inbox:' || v_peer::text, true);
  return true;
end $$;
revoke all on function public.set_whisper_typing(uuid, boolean, boolean) from public, anon;
grant execute on function public.set_whisper_typing(uuid, boolean, boolean) to authenticated;

create or replace function public.ack_whisper_messages(p_message_ids uuid[], p_read boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare v_receiver uuid := auth.uid(); v_ids uuid[] := p_message_ids[1:200];
begin
  if v_receiver is null then return; end if;
  update public.direct_messages d set delivered_at = coalesce(d.delivered_at, now()),
    read_at = case when p_read then coalesce(d.read_at, now()) else d.read_at end
  where d.id = any(v_ids) and d.sender_id <> v_receiver
    and (d.delivered_at is null or (p_read and d.read_at is null))
    and exists(select 1 from public.conversations c where c.id = d.conversation_id and v_receiver in(c.user_a, c.user_b));
  if p_read then
    update public.conversations c set
      user_a_last_read_at = case when c.user_a = v_receiver then greatest(c.user_a_last_read_at, seen.stamp) else c.user_a_last_read_at end,
      user_b_last_read_at = case when c.user_b = v_receiver then greatest(c.user_b_last_read_at, seen.stamp) else c.user_b_last_read_at end
    from (select conversation_id, max(created_at) stamp from public.direct_messages
      where id = any(v_ids) and sender_id <> v_receiver and read_at is not null group by conversation_id) seen
    where c.id = seen.conversation_id and v_receiver in(c.user_a,c.user_b);
  end if;
end $$;
revoke all on function public.ack_whisper_messages(uuid[], boolean) from public, anon;
grant execute on function public.ack_whisper_messages(uuid[], boolean) to authenticated;

-- Preserve the existing database-change fallback through reconnect/deploy order.
do $$ begin
  if exists(select 1 from pg_publication where pubname = 'supabase_realtime') and not exists(
    select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'direct_messages') then
    alter publication supabase_realtime add table public.direct_messages;
  end if;
end $$;
commit;
