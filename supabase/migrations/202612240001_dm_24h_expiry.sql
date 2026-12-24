-- 2026-12-24 — Direct chats disappear after 24 hours, for BOTH participants,
-- and are physically removed from the database. Default ON; opt out in Settings.
--
-- WHY THE RULE LIVES HERE
--
-- A client-only timer would let one device keep messages the other deleted (or
-- never run at all while the app is closed), so the expiry is a database
-- invariant with three layers:
--
--   1. `profiles.chat_auto_delete_24h` (default TRUE) is the account opt-out.
--      A conversation expires only while BOTH participants have it ON. One
--      person turning it off preserves the shared chat for both; otherwise one
--      user's preference would silently destroy the other person's kept chat.
--   2. A RESTRICTIVE select policy on `direct_messages` hides rows older than
--      24 hours the instant they expire, even if the physical sweep has not run
--      yet. The definer RPCs that read `direct_messages` for inbox previews and
--      unread counts carry the same predicate, because definer functions skip
--      RLS.
--   3. `sweep_expired_direct_messages()` DELETEs those rows (cascading pins and
--      reactions), queues Cloudinary photo assets for destruction, deletes
--      Supabase Storage voice-note objects, and clears message alerts. The
--      existing `whisper_broadcast_direct_message` trigger then broadcasts
--      DELETE to `inbox:<both users>`, so an open web chat or native thread
--      drops the messages live and the native local cache tombstones them.
--
-- SCHEDULING: pg_cron when available, the CRON_SECRET-gated /api/chat/sweep
-- backstop route, and a throttled `sweep_my_expired_direct_messages()` call on
-- chat/inbox open from both clients. Expiry never depends on any single one.

begin;

-- ---------------------------------------------------------------------------
-- 1. Default-ON opt-out preference
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column if not exists chat_auto_delete_24h boolean not null default true;

do $$ begin
  execute 'grant select(chat_auto_delete_24h) on public.profiles to authenticated';
exception when others then null; end $$;
do $$ begin
  execute 'grant update(chat_auto_delete_24h) on public.profiles to authenticated';
exception when others then null; end $$;

comment on column public.profiles.chat_auto_delete_24h is
  'Default on: 1:1 chat messages are deleted 24 hours after they are sent for both participants. Turning this off keeps chats; if either participant turns it off, their shared conversation is kept.';

-- ---------------------------------------------------------------------------
-- 2. One predicate: is this conversation on the 24-hour clock?
--
-- Returns false (keep) unless both profile rows exist and both are opted in.
-- When called by a signed-in client, the caller must be a participant — so the
-- helper cannot be used to probe another pair's preference. The sweep calls it
-- with no auth.uid() (service_role / cron), where the membership check is
-- intentionally skipped.
-- ---------------------------------------------------------------------------

create or replace function public.conversation_auto_delete_24h(p_conversation_id uuid)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_expires boolean;
begin
  if p_conversation_id is null then return false; end if;
  if auth.uid() is not null and not exists (
    select 1 from public.conversations c
     where c.id = p_conversation_id and auth.uid() in (c.user_a, c.user_b)
  ) then
    return false;
  end if;

  select coalesce(pa.chat_auto_delete_24h, true) and coalesce(pb.chat_auto_delete_24h, true)
    into v_expires
    from public.conversations c
    join public.profiles pa on pa.id = c.user_a
    join public.profiles pb on pb.id = c.user_b
   where c.id = p_conversation_id;

  return coalesce(v_expires, false);
end $$;

revoke all on function public.conversation_auto_delete_24h(uuid) from public, anon;
grant execute on function public.conversation_auto_delete_24h(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Restrictive visibility policy on direct_messages
--
-- Restrictive policies are ANDed with the existing membership SELECT policy, so
-- we do not have to guess its name or replace it. Service role / definer sweep
-- code bypasses RLS and still sees the rows it needs to delete.
-- ---------------------------------------------------------------------------

drop policy if exists "Direct messages expire after 24 hours" on public.direct_messages;
create policy "Direct messages expire after 24 hours"
  on public.direct_messages as restrictive for select to authenticated
  using (
    created_at > clock_timestamp() - interval '24 hours'
    or not public.conversation_auto_delete_24h(conversation_id)
  );

-- ---------------------------------------------------------------------------
-- 4. The physical sweep
-- ---------------------------------------------------------------------------

create or replace function public.sweep_expired_direct_messages_core(
  p_limit integer default 200,
  p_owner uuid default null
)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 1000);
  v_doomed uuid[];
  v_storage text[];
  v_deleted integer := 0;
begin
  select coalesce(array_agg(id), '{}'::uuid[]) into v_doomed
    from (
      select d.id
        from public.direct_messages d
        join public.conversations c on c.id = d.conversation_id
        join public.profiles pa on pa.id = c.user_a
        join public.profiles pb on pb.id = c.user_b
       where d.created_at <= clock_timestamp() - interval '24 hours'
         and coalesce(pa.chat_auto_delete_24h, true) = true
         and coalesce(pb.chat_auto_delete_24h, true) = true
         and (p_owner is null or p_owner in (c.user_a, c.user_b))
       order by d.created_at
       limit v_limit
    ) candidates;

  if coalesce(array_length(v_doomed, 1), 0) = 0 then return 0; end if;

  -- Queue per-message Cloudinary photos in the same transaction as the delete.
  -- The existing drainer (/api/cloudinary/sweep) holds the destroy secret.
  -- Shared GIF/sticker URLs live in `media_url`, never `image_path`, so they
  -- are deliberately not touched.
  if to_regclass('public.cloudinary_deletion_queue') is not null then
    insert into public.cloudinary_deletion_queue (url)
    select distinct d.image_path
      from public.direct_messages d
     where d.id = any(v_doomed)
       and d.image_path like 'https://res.cloudinary.com/%'
    on conflict (url) do nothing;
  end if;

  -- Voice notes and legacy view-once photos stored in Supabase Storage.
  if to_regclass('storage.objects') is not null then
    select coalesce(array_agg(distinct name), '{}'::text[]) into v_storage
      from (
        select d.audio_path as name
          from public.direct_messages d
         where d.id = any(v_doomed) and d.audio_path is not null
        union
        select d.image_path as name
          from public.direct_messages d
         where d.id = any(v_doomed)
           and d.image_path is not null
           and d.image_path not like 'https://res.cloudinary.com/%'
      ) assets;

    if coalesce(array_length(v_storage, 1), 0) > 0 then
      delete from storage.objects
       where bucket_id in ('voice-messages', 'view-once-photos')
         and name = any(v_storage);
    end if;
  end if;

  -- Row delete fires `whisper_broadcast_direct_message` (DELETE) for both
  -- participants, and cascades pinned_messages and message_reactions.
  delete from public.direct_messages where id = any(v_doomed);
  get diagnostics v_deleted = row_count;

  -- Alerts about a deleted message must not linger in the notification tray.
  if to_regclass('public.notifications') is not null then
    delete from public.notifications
     where type = 'message' and source_id = any(v_doomed);
  end if;

  return v_deleted;
end $$;

-- Global sweep: cron / server route only. Clients must not be able to trigger a
-- database-wide delete.
create or replace function public.sweep_expired_direct_messages(p_limit integer default 200)
returns integer
language sql security definer set search_path = '' as $$
  select public.sweep_expired_direct_messages_core(p_limit, null);
$$;
revoke all on function public.sweep_expired_direct_messages(integer) from public, anon, authenticated;
grant execute on function public.sweep_expired_direct_messages(integer) to service_role;

-- Lazy client sweep: scoped to conversations the signed-in user belongs to.
-- Called on chat/inbox open (throttled on the client) so expiry and physical
-- deletion do not depend on a scheduler being installed.
create or replace function public.sweep_my_expired_direct_messages(p_limit integer default 100)
returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return 0; end if;
  return public.sweep_expired_direct_messages_core(p_limit, auth.uid());
end $$;
revoke all on function public.sweep_my_expired_direct_messages(integer) from public, anon;
grant execute on function public.sweep_my_expired_direct_messages(integer) to authenticated, service_role;

revoke all on function public.sweep_expired_direct_messages_core(integer, uuid) from public, anon, authenticated;
grant execute on function public.sweep_expired_direct_messages_core(integer, uuid) to service_role;

-- Conversations currently on the 24-hour clock for the signed-in user. The
-- native local-first SQLite cache uses this to purge offline history that never
-- received a DELETE broadcast while the app was closed.
create or replace function public.chat_expiry_conversation_ids()
returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(c.id), '{}'::uuid[])
    from public.conversations c
    join public.profiles pa on pa.id = c.user_a
    join public.profiles pb on pb.id = c.user_b
   where (c.user_a = auth.uid() or c.user_b = auth.uid())
     and coalesce(pa.chat_auto_delete_24h, true) = true
     and coalesce(pb.chat_auto_delete_24h, true) = true
$$;
revoke all on function public.chat_expiry_conversation_ids() from public, anon;
grant execute on function public.chat_expiry_conversation_ids() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Definer RPCs that read direct_messages must honour the same window
-- ---------------------------------------------------------------------------

-- Inbox previews (definer, skips RLS).
create or replace function public.inbox_message_previews(p_conversation_ids uuid[])
returns setof public.direct_messages
language sql stable security definer set search_path = public
as $$
  select distinct on (m.conversation_id) m.*
  from public.direct_messages m
  where m.conversation_id = any (coalesce(p_conversation_ids, '{}'))
    and (m.created_at > clock_timestamp() - interval '24 hours'
         or not public.conversation_auto_delete_24h(m.conversation_id))
    and exists (
      select 1 from public.conversations c
      where c.id = m.conversation_id
        and (c.user_a = auth.uid() or c.user_b = auth.uid())
    )
  order by m.conversation_id, m.created_at desc, m.id desc;
$$;
revoke all on function public.inbox_message_previews(uuid[]) from public, anon;
grant execute on function public.inbox_message_previews(uuid[]) to authenticated;

-- Unread DM counts (definer, skips RLS).
create or replace function public.unread_message_counts(conversation_ids uuid[])
returns table (conversation_id uuid, unread bigint)
language sql stable security definer set search_path = public
as $$
  select m.conversation_id, count(*)::bigint
  from public.direct_messages m
  where m.conversation_id = any (coalesce(conversation_ids, '{}'))
    and m.sender_id <> auth.uid()
    and m.read_at is null
    and (m.created_at > clock_timestamp() - interval '24 hours'
         or not public.conversation_auto_delete_24h(m.conversation_id))
    and exists (
      select 1 from public.conversations c
      where c.id = m.conversation_id
        and (c.user_a = auth.uid() or c.user_b = auth.uid())
    )
  group by m.conversation_id
$$;
revoke all on function public.unread_message_counts(uuid[]) from public;
grant execute on function public.unread_message_counts(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Best-effort pg_cron scheduling (hourly; the lazy client sweep covers the
--    gap on projects where pg_cron is not installed).
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.unschedule('sweep-expired-dms');
    exception when others then null; end;
    begin
      perform cron.schedule(
        'sweep-expired-dms',
        '7 * * * *',
        $cron$select public.sweep_expired_direct_messages(500);$cron$
      );
    exception when others then
      raise notice 'Could not schedule expired DM sweep: %', sqlerrm;
    end;
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
