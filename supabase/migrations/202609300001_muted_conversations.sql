-- Per-conversation mute for notification actions. Never changes message delivery.
create table if not exists public.muted_conversations (
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  created_at timestamptz not null default now(),
  muted_until timestamptz not null,
  primary key (user_id, conversation_id)
);

alter table public.muted_conversations enable row level security;

-- A user can mute only a conversation they participate in.
drop policy if exists "Participants manage own conversation mutes" on public.muted_conversations;
create policy "Participants manage own conversation mutes" on public.muted_conversations
  for all to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.conversations c
      where c.id = conversation_id and auth.uid() in (c.user_a, c.user_b)
    )
  )
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.conversations c
      where c.id = conversation_id and auth.uid() in (c.user_a, c.user_b)
    )
  );

create index if not exists muted_conversations_conversation_idx
  on public.muted_conversations (conversation_id);
