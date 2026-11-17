-- Reactions are inbox activity, not synthetic direct_messages. Keep the latest
-- reaction query exact and indexed even for a conversation with years of chat.
alter table public.message_reactions add column if not exists conversation_id uuid
  references public.conversations(id) on delete cascade;
update public.message_reactions r set conversation_id = m.conversation_id
from public.direct_messages m where m.id = r.message_id and r.conversation_id is distinct from m.conversation_id;
alter table public.message_reactions alter column conversation_id set not null;

create or replace function public.stamp_inbox_reaction()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  select m.conversation_id into new.conversation_id from public.direct_messages m where m.id = new.message_id;
  if new.conversation_id is null then raise exception 'Message not available'; end if;
  if tg_op = 'INSERT' then
    new.created_at := clock_timestamp();
  elsif new.emoji is distinct from old.emoji or new.message_id is distinct from old.message_id then
    new.created_at := clock_timestamp();
  else
    new.created_at := old.created_at;
  end if;
  return new;
end $$;
revoke all on function public.stamp_inbox_reaction() from public, anon, authenticated;
drop trigger if exists message_reactions_inbox_stamp on public.message_reactions;
create trigger message_reactions_inbox_stamp before insert or update on public.message_reactions
for each row execute function public.stamp_inbox_reaction();
create index if not exists message_reactions_inbox_activity_idx
on public.message_reactions(conversation_id, created_at desc, message_id desc, user_id desc);

create or replace function public.inbox_reaction_previews(p_conversation_ids uuid[])
returns table(conversation_id uuid, message_id uuid, user_id uuid, emoji text, created_at timestamptz, message jsonb)
language sql stable security invoker set search_path = public, pg_temp as $$
  select c.id, latest.message_id, latest.user_id, latest.emoji, latest.created_at, latest.message
  from public.conversations c
  cross join lateral (
    select r.message_id, r.user_id, r.emoji, r.created_at,
      jsonb_build_object('sender_id', m.sender_id,
        'content', case when m.is_view_once then null else m.content end,
        'is_view_once', m.is_view_once, 'media_kind', m.media_kind,
        'image_path', case when m.image_path is not null then 'photo' else null end,
        'image_viewed_at', m.image_viewed_at,
        'audio_path', case when m.audio_path is not null then 'audio' else null end,
        'audio_viewed_at', m.audio_viewed_at) as message
    from public.message_reactions r join public.direct_messages m on m.id = r.message_id
    where r.conversation_id = c.id and m.conversation_id = c.id
      and r.user_id in (c.user_a, c.user_b)
    order by r.created_at desc, r.message_id desc, r.user_id desc limit 1
  ) latest
  where c.id = any((coalesce(p_conversation_ids, '{}'))[:300])
    and (c.user_a = auth.uid() or c.user_b = auth.uid());
$$;
revoke all on function public.inbox_reaction_previews(uuid[]) from public, anon;
grant execute on function public.inbox_reaction_previews(uuid[]) to authenticated;
-- This table is already published by the chat reactions migration. Full old
-- records also let removal events restore the right inbox preview.
alter table public.message_reactions replica identity full;
notify pgrst, 'reload schema';
