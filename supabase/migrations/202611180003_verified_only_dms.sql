-- 2026-11-18 — "Only verified accounts can message me".
--
-- A verified account may close its inbox to unverified senders. The switch is
-- a column on `profiles` so both clients can read and write it the same way
-- they handle every other notification preference.
--
-- Two rules keep it honest:
--   * it only bites while the OWNER is genuinely verified (`user_is_verified`,
--     which checks the live badge and its expiry) — a lapsed badge cannot keep
--     a gate standing; and
--   * it is enforced in the database on both ways a person can be messaged
--     (a chat DM and a whisper into the inbox), so hiding a button is never the
--     whole rule.
begin;

alter table public.profiles add column if not exists verified_only_dms boolean not null default false;

-- The setting is the account owner's own, like the notify_* switches beside it.
do $$ begin
  execute 'grant update(verified_only_dms) on public.profiles to authenticated';
exception when others then null; end $$;

comment on column public.profiles.verified_only_dms is
  'Verified accounts only: refuse new messages from senders who are not currently verified. Ignored while the owner is not verified.';

/* ---------------------------------------------------------------------------
 * The one predicate. `true` = refuse this message.
 *
 * plpgsql (not sql) on purpose: the badge check is only reached when the gate
 * is actually on, so a database whose verification helpers differ still
 * answers "allow" instead of failing a send.
 * ------------------------------------------------------------------------ */
create or replace function public.verified_only_dm_refusal(p_sender uuid, p_recipient uuid)
returns boolean
language plpgsql stable security definer set search_path='' as $$
declare v_gate boolean;
begin
  if p_sender is null or p_recipient is null or p_sender=p_recipient then return false; end if;
  select coalesce(p.verified_only_dms,false) into v_gate from public.profiles p where p.id=p_recipient;
  if not coalesce(v_gate,false) then return false; end if;
  -- A gate nobody is entitled to set: the owner's badge must be live.
  if not public.user_is_verified(p_recipient) then return false; end if;
  return not public.user_is_verified(p_sender);
end $$;
revoke all on function public.verified_only_dm_refusal(uuid,uuid) from public, anon, authenticated;
grant execute on function public.verified_only_dm_refusal(uuid,uuid) to service_role;

/* ---------------------------------------------------------------------------
 * Chat. The recipient is the other participant of the conversation, so the
 * gate cannot be dodged by opening a thread through another route.
 * ------------------------------------------------------------------------ */
create or replace function public.verified_only_dm_guard()
returns trigger
language plpgsql security definer set search_path='' as $$
declare v_recipient uuid;
begin
  if auth.uid() is null or new.sender_id is distinct from auth.uid() then return new; end if;
  select case when c.user_a=new.sender_id then c.user_b else c.user_a end
    into v_recipient
    from public.conversations c where c.id=new.conversation_id;
  if public.verified_only_dm_refusal(new.sender_id,v_recipient) then
    raise exception 'verified_only_messages: This person only accepts messages from verified accounts.'
      using errcode='WH205';
  end if;
  return new;
end $$;
drop trigger if exists verified_only_dm_guard on public.direct_messages;
create trigger verified_only_dm_guard before insert on public.direct_messages
  for each row execute function public.verified_only_dm_guard();

/* ---------------------------------------------------------------------------
 * Anonymous whispers into an inbox. Signed-out visitors and server imports
 * have no auth.uid() and are left to the route's own checks.
 * ------------------------------------------------------------------------ */
create or replace function public.verified_only_whisper_guard()
returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then return new; end if;
  if public.verified_only_dm_refusal(auth.uid(),new.recipient_id) then
    raise exception 'verified_only_messages: This person only accepts messages from verified accounts.'
      using errcode='WH205';
  end if;
  return new;
end $$;
drop trigger if exists verified_only_whisper_guard on public.messages;
create trigger verified_only_whisper_guard before insert on public.messages
  for each row execute function public.verified_only_whisper_guard();

revoke all on function public.verified_only_dm_guard() from public, anon, authenticated;
revoke all on function public.verified_only_whisper_guard() from public, anon, authenticated;

notify pgrst,'reload schema';
commit;
