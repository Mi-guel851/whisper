begin;

alter table public.direct_messages add column if not exists edited_at timestamptz;
grant select (edited_at) on public.direct_messages to authenticated;

create or replace function public.dm_chat_capabilities()
returns jsonb language sql stable security invoker set search_path='' as $$
 select case when auth.uid() is not null then jsonb_build_object('edit_window_seconds',900,'voice_modes',true) else '{}'::jsonb end
$$;
revoke all on function public.dm_chat_capabilities() from public,anon;
grant execute on function public.dm_chat_capabilities() to authenticated;

-- Protect the edit window even if an older client directly updates content.
create or replace function public.guard_direct_message_edit()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if coalesce(auth.role(),'')='service_role' or (auth.uid() is null and auth.role() is null) then return new; end if;
 if new.id is distinct from old.id or new.sender_id is distinct from old.sender_id
    or new.conversation_id is distinct from old.conversation_id or new.created_at is distinct from old.created_at then
  raise exception 'A sent message identity and timestamp cannot be changed';
 end if;
 if new.is_view_once is distinct from old.is_view_once then raise exception 'A sent message mode cannot be changed'; end if;
 if new.content is distinct from old.content then
  if auth.uid() is null or auth.uid()<>old.sender_id or not public.is_conversation_participant(old.conversation_id)
     or old.created_at < clock_timestamp()-interval '15 minutes' or old.created_at > clock_timestamp()+interval '1 second'
     or old.is_view_once is true or old.image_path is not null or old.image_viewed_at is not null
     or old.audio_path is not null or old.audio_viewed_at is not null or old.media_url is not null or old.media_kind is not null then
   raise exception 'This message can no longer be edited';
  end if;
  if new.content is null or char_length(trim(new.content)) not between 1 and 4000 then raise exception 'Use 1 to 4000 characters'; end if;
  new.edited_at := clock_timestamp();
 end if;
 return new;
end $$;
drop trigger if exists guard_direct_message_edit on public.direct_messages;
create trigger guard_direct_message_edit before update of content,is_view_once,id,sender_id,conversation_id,created_at on public.direct_messages for each row execute function public.guard_direct_message_edit();

create or replace function public.edit_direct_message(message_id uuid,new_content text)
returns public.direct_messages language plpgsql security definer set search_path='' as $$
declare m public.direct_messages;
begin
 if auth.uid() is null then raise exception 'Not authenticated'; end if;
 select * into m from public.direct_messages where id=message_id for update;
 if not found or m.sender_id<>auth.uid() or not public.is_conversation_participant(m.conversation_id) then raise exception 'Message not found'; end if;
 if m.created_at<clock_timestamp()-interval '15 minutes' or m.created_at>clock_timestamp()+interval '1 second' or m.is_view_once is true
   or m.image_path is not null or m.image_viewed_at is not null or m.audio_path is not null or m.audio_viewed_at is not null or m.media_url is not null or m.media_kind is not null then raise exception 'This message can no longer be edited'; end if;
 if char_length(trim(coalesce(new_content,''))) not between 1 and 4000 then raise exception 'Use 1 to 4000 characters'; end if;
 update public.direct_messages set content=trim(new_content),edited_at=clock_timestamp() where id=message_id returning * into m;
 return m;
end $$;
revoke all on function public.edit_direct_message(uuid,text) from public,anon;
grant execute on function public.edit_direct_message(uuid,text) to authenticated;

-- Keep a private receipt after consumption/deletion: an undeleted spent file
-- must never become readable again as an apparently "uncommitted" upload.
create table if not exists public.dm_voice_upload_receipts (
 storage_path text primary key, message_id uuid, created_at timestamptz not null default now()
);
alter table public.dm_voice_upload_receipts enable row level security;
revoke all on public.dm_voice_upload_receipts from public,anon,authenticated;
-- Existing orphaned objects are fail-closed; only new uploads get staging access.
insert into public.dm_voice_upload_receipts(storage_path)
 select name from storage.objects where bucket_id='voice-messages' on conflict do nothing;
create or replace function public.is_uncommitted_voice_upload(object_path text)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null
 and exists(select 1 from storage.objects o where o.bucket_id='voice-messages' and o.name=object_path and coalesce(to_jsonb(o)->>'owner_id',to_jsonb(o)->>'owner')=auth.uid()::text)
 and not exists(select 1 from public.dm_voice_upload_receipts r where r.storage_path=object_path)
 and not exists(select 1 from public.direct_messages d where d.audio_path=object_path)
$$;
revoke all on function public.is_uncommitted_voice_upload(text) from public,anon;
grant execute on function public.is_uncommitted_voice_upload(text) to authenticated;

-- Preserve the current free-voice contract and existing chat-access triggers.
-- Explicit opt-out is allowed; old callers still default to view-once.
create or replace function public.send_voice_note(target_conversation_id uuid,storage_path text,duration_ms integer,waveform jsonb,mime_type text,caption text default null,reply_to uuid default null,view_once boolean default true)
returns public.direct_messages language plpgsql security definer set search_path='' as $$
declare m public.direct_messages; base_mime text:=split_part(mime_type,';',1);
begin
 if auth.uid() is null or not public.is_conversation_participant(target_conversation_id) then raise exception 'Conversation not found'; end if;
 if storage_path is null or split_part(storage_path,'/',1)<>target_conversation_id::text then raise exception 'Invalid audio path'; end if;
 if duration_ms is null or duration_ms not between 1 and 120000 or char_length(coalesce(caption,''))>500
   or char_length(coalesce(waveform::text,''))>16000 or base_mime is null or base_mime not in ('audio/webm','audio/ogg','audio/mp4','audio/aac','audio/mpeg','audio/wav') then raise exception 'Invalid voice note'; end if;
 if reply_to is not null and not exists(select 1 from public.direct_messages d where d.id=reply_to and d.conversation_id=target_conversation_id) then raise exception 'Reply message not found'; end if;
 perform pg_advisory_xact_lock(hashtextextended(storage_path,0));
 if not exists(select 1 from storage.objects o where o.bucket_id='voice-messages' and o.name=storage_path and coalesce(to_jsonb(o)->>'owner_id',to_jsonb(o)->>'owner')=auth.uid()::text)
   or exists(select 1 from public.direct_messages d where d.audio_path=storage_path)
   or exists(select 1 from public.dm_voice_upload_receipts r where r.storage_path=send_voice_note.storage_path) then raise exception 'Invalid audio path'; end if;
 insert into public.direct_messages(conversation_id,sender_id,content,reply_to_id,audio_path,audio_duration_ms,audio_waveform,audio_mime,is_view_once)
 values(target_conversation_id,auth.uid(),nullif(trim(coalesce(caption,'')),''),reply_to,storage_path,duration_ms,waveform,base_mime,coalesce(view_once,true)) returning * into m;
 insert into public.dm_voice_upload_receipts(storage_path,message_id) values(storage_path,m.id);
 update public.conversations set last_message_at=now(),last_message_sender_id=auth.uid() where id=target_conversation_id;
 return m;
end $$;
revoke all on function public.send_voice_note(uuid,text,integer,jsonb,text,text,uuid,boolean) from public,anon;
grant execute on function public.send_voice_note(uuid,text,integer,jsonb,text,text,uuid,boolean) to authenticated;

-- Only lasting audio may be signed/downloaded directly by participants.
-- The view-once HTTP endpoint uses service role and its atomic consumption path.
drop policy if exists "Participants can read voice notes" on storage.objects;
create policy "Participants can read voice notes" on storage.objects for select to authenticated using (
 bucket_id='voice-messages' and (
  exists(select 1 from public.direct_messages d where d.audio_path=name and d.is_view_once is false and public.is_conversation_participant(d.conversation_id))
  or public.is_uncommitted_voice_upload(name)
 )
);

create or replace function public.clear_opened_activity(target_conversation_id uuid default null,target_post_id uuid default null,feed_scope boolean default false)
returns uuid[] language plpgsql security definer set search_path='' as $$
declare removed uuid[]; actor uuid:=auth.uid();
begin
 if actor is null then raise exception 'Not authenticated'; end if;
 if target_conversation_id is not null and not public.is_conversation_participant(target_conversation_id) then raise exception 'Conversation not found'; end if;
 with deleted as (delete from public.notifications n where n.user_id=actor and n.created_at<=statement_timestamp() and (
  (target_conversation_id is not null and n.type='message' and coalesce(n.metadata->>'type','message')<>'call' and coalesce(n.title,'') !~* '\mcall\M' and (
   coalesce(n.metadata->>'conversation_id',n.metadata->>'conversationId')=target_conversation_id::text
   or split_part(split_part(coalesce(n.metadata->>'route',''), '?',1),'#',1)='/chat/'||target_conversation_id::text))
  or (n.type in ('public_feed','reply') and (feed_scope or (target_post_id is not null and coalesce(n.metadata->>'post_id',n.metadata->>'postId')=target_post_id::text)))
 ) returning n.id) select coalesce(array_agg(id),array[]::uuid[]) into removed from deleted;
 return removed;
end $$;
revoke all on function public.clear_opened_activity(uuid,uuid,boolean) from public,anon;
grant execute on function public.clear_opened_activity(uuid,uuid,boolean) to authenticated;

notify pgrst, 'reload schema';
commit;
