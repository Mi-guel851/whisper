-- Presence scoping preparation (phase 4 structural, 2026-12-31).
--
-- MANUAL MIGRATION: apply in the Supabase SQL editor / migration runner.
-- The native client does NOT switch topics when this lands; it keeps the
-- shared global `whisper-presence` channel (web + native share it, so a
-- unilateral native switch would split the roster and every cross-platform
-- dot would go dark). This migration only prepares the authorization for
-- per-user private presence topics `presence:<user_id>` so a coordinated
-- server+web+native rollout can adopt them without another schema change:
--
--   * a user tracks (INSERT) only on their own topic;
--   * a user subscribes (SELECT) to their own topic and to topics of
--     conversation peers / friends — the only dots any client renders;
--   * restrictive guards stop the permissive "non-call whisper topics
--     allowed" policy (202609100006) from bypassing the above for
--     presence:* topics, mirroring the inbox:* guards (202610310003).
--
-- Verified against existing migrations: realtime.messages RLS is enabled
-- by 202609100006, `conversations(user_a,user_b)` and
-- `friends(user_id,friend_id)` are the peer relations every other policy
-- uses. Until the coordinated rollout, client-side presence cost is
-- bounded by interest-filtered, coalesced emits in lib/presence.ts.

begin;

create or replace function public.whisper_presence_topic_owner(p_topic text)
returns uuid language plpgsql immutable set search_path = public as $$
begin
  if p_topic !~ '^presence:[0-9a-fA-F-]{36}$' then return null; end if;
  return split_part(p_topic, ':', 2)::uuid;
exception when invalid_text_representation then return null;
end $$;
revoke all on function public.whisper_presence_topic_owner(text) from public, anon;
grant execute on function public.whisper_presence_topic_owner(text) to authenticated;

-- Track only on your own topic.
drop policy if exists whisper_presence_track_own on realtime.messages;
create policy whisper_presence_track_own on realtime.messages
  for insert to authenticated
  with check (
    extension = 'presence'
    and public.whisper_presence_topic_owner(realtime.topic()) = auth.uid()
  );

-- Subscribe to your own topic and to peers'/friends' topics.
drop policy if exists whisper_presence_read_peers on realtime.messages;
create policy whisper_presence_read_peers on realtime.messages
  for select to authenticated
  using (
    extension = 'presence'
    and (
      public.whisper_presence_topic_owner(realtime.topic()) = auth.uid()
      or exists (
        select 1 from public.conversations c
        where (c.user_a = auth.uid() and c.user_b = public.whisper_presence_topic_owner(realtime.topic()))
           or (c.user_b = auth.uid() and c.user_a = public.whisper_presence_topic_owner(realtime.topic()))
      )
      or exists (
        select 1 from public.friends f
        where f.user_id = auth.uid()
          and f.friend_id = public.whisper_presence_topic_owner(realtime.topic())
      )
    )
  );

-- Restrictive guards: presence:* topics must satisfy the policies above
-- even though a permissive policy allows other non-call topics.
drop policy if exists whisper_presence_read_guard on realtime.messages;
create policy whisper_presence_read_guard on realtime.messages
  as restrictive for select to authenticated
  using (
    realtime.topic() not like 'presence:%'
    or public.whisper_presence_topic_owner(realtime.topic()) = auth.uid()
    or exists (
      select 1 from public.conversations c
      where (c.user_a = auth.uid() and c.user_b = public.whisper_presence_topic_owner(realtime.topic()))
         or (c.user_b = auth.uid() and c.user_a = public.whisper_presence_topic_owner(realtime.topic()))
    )
    or exists (
      select 1 from public.friends f
      where f.user_id = auth.uid()
        and f.friend_id = public.whisper_presence_topic_owner(realtime.topic())
    )
  );

drop policy if exists whisper_presence_write_guard on realtime.messages;
create policy whisper_presence_write_guard on realtime.messages
  as restrictive for insert to authenticated
  with check (
    realtime.topic() not like 'presence:%'
    or public.whisper_presence_topic_owner(realtime.topic()) = auth.uid()
  );

commit;
