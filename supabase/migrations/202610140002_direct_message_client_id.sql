-- Client message ids: a retried send can never create a second message.
--
-- THE BUG THIS CLOSES
--
-- The outbox retries a message whose response was lost. If the server committed
-- the insert and the connection died before the acknowledgement arrived, the
-- retry inserts the SAME message a second time: the recipient sees it twice, and
-- the notification trigger pushes twice. Which one is worse depends on who you
-- are — the sender sees a doubled bubble, the recipient a doubled alert.
--
-- WHAT IS ADDED
--
-- `direct_messages.client_id text` plus a partial unique index on
-- `(conversation_id, client_id)`. The client already generates a stable id per
-- composed message (`OutboxEntry.id` — one per tap, kept across retries,
-- restarts and reconnects) and now sends it with the insert. A second insert
-- carrying the same id for the same conversation is refused by the index, and
-- the client treats that refusal as "already delivered", fetching the existing
-- row.
--
-- WHY THE INDEX IS PARTIAL AND THE COLUMN NULLABLE
--
-- Every existing row, every web client insert and every media send has no client
-- id, and `null` values do not collide in a Postgres unique index — so the
-- constraint applies only to clients that opt in, and the web app keeps
-- inserting exactly as it does today.
--
-- WHY `(conversation_id, client_id)` AND NOT `client_id` ALONE
--
-- The client id is generated on the device and is only meaningful within the
-- conversation it was written in. Scoping the uniqueness to the conversation
-- means a bug that reuses an id across threads cannot block a legitimate
-- message in a different one.
--
-- Grants: the column is written by the author of the row through the existing
-- INSERT policy. Nothing new is readable: `direct_messages` SELECT is already
-- restricted to conversation participants (202609070001).
--
-- Additive and re-runnable.

alter table public.direct_messages
  add column if not exists client_id text;

do $$
begin
  if exists (
    select 1
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'direct_messages'
       and column_name = 'client_id'
  ) then
    -- Long enough for the outbox's own ids, short enough that the column cannot
    -- be used as a payload store: the app sends `notif-<base36>-<random>` or a
    -- uuid, both well under 64 characters.
    if not exists (
      select 1
        from pg_constraint
       where conname = 'direct_messages_client_id_length'
         and conrelid = 'public.direct_messages'::regclass
    ) then
      alter table public.direct_messages
        add constraint direct_messages_client_id_length
        check (client_id is null or (length(client_id) between 1 and 64));
    end if;
  end if;
end $$;

create unique index if not exists direct_messages_conversation_client_id_key
  on public.direct_messages (conversation_id, client_id)
  where client_id is not null;

comment on column public.direct_messages.client_id is
  'Stable per-composed-message id from the sending client (whisper-native outbox). Null for web and media sends. Unique within a conversation so a retried insert cannot duplicate a message or its push.';
