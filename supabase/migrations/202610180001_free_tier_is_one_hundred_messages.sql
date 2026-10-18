-- ============================================================================
-- 202610180001_free_tier_is_one_hundred_messages.sql
--
-- THE RULE, STATED ONCE: the 40-coin conversation unlock is what message #101
-- costs. It is not what a photo costs, and it is not what a caption costs.
--
-- WHY THIS MIGRATION EXISTS
--
-- 202609170001 introduced the free tier and 202609190005 §4 added the
-- 100-message cap. Read together, those two migrations were meant to produce
-- one product rule: talk freely for a hundred messages, then pay. What the
-- assembled policy actually says is three rules:
--
--   1. text-only: `media_url is null`                        -> a photo in an
--      unlocked conversation is fine, a photo in a free one is refused;
--   2. 1..500 characters, `char_length(coalesce(content,'')) between 1 and
--      500`                                                  -> a 501-character
--      message needs the unlock;
--   3. fewer than 100 sent                                 -> message #101 needs
--      the unlock.
--
-- Rule (1) and half of rule (2) are the surprise, and they are what users hit
-- first. Both clients put a chat photo in `image_path` and a voice note in
-- `audio_path`, never in `media_url` (web app/chat/[conversationId]/page.tsx
-- near its view-once insert; whisper-native/lib/dms.ts `sendPhotoMessage`), so
-- `media_url is null` is TRUE for every attachment either client sends. The
-- free arm therefore does not block attachments — it blocks the *empty*
-- attachment row, because `content` is NULL and the length test demands 1..500.
-- The result, reproduced in tests/sql/chat-send-gates.check.mjs:
--
--   photo with no caption        REFUSED by RLS   <- what the send button does
--   the same photo, "look!"      ACCEPTED         <- what happens if you type
--   voice note, no caption       REFUSED by RLS      one word of caption first
--
-- So a paid feature has been riding on whether the sender felt like typing, and
-- a legitimate view-once photo — the one the composer sends when you just tap
-- the shutter — fails with a row-level-security error instead of a price. This
-- closes both halves: within the free allowance a row needs *either* text or an
-- attachment, and the 500-character cap stays a cap rather than a minimum.
--
-- WHAT THIS DOES NOT CHANGE
--
--   * the 40-coin unlock still buys what it always bought: message #101, an
--     uncapped message length, and unlimited media. It just no longer also
--     charges for the first hundred;
--   * a photo in chat still costs its own 10 coins (`spend_coins_for_image`)
--     and a voice note its own 20 (`send_voice_note`). Those are the prices the
--     feature has; they are charged by definer RPCs, not by this policy, and
--     are untouched here;
--   * the relationship arm is untouched: `can_send_free_message` still requires
--     an accepted friendship or a pending request *you sent*. Blocking, bans and
--     the block table all still refuse exactly as before;
--   * `free_messages_remaining` still counts every message the sender has
--     written in the conversation, attachments included — so a photo spends one
--     of the hundred like any other message.
--
-- PART 2 — the thread itself
--
-- Both clients open a chat with a direct, client-side INSERT into
-- `public.conversations` (web startChat, native startChatWithFriend). No
-- migration in this repository has ever created an INSERT policy for that
-- table: 202609090002's header says the production one "is not in this
-- repository's history", and supabase/scripts/rls-audit.sql:15 lists
-- `conversations` as one of the four tables whose policies live only in the
-- dashboard database — a database rebuilt from these migrations alone leaves
-- the write denied, and then nobody on either client can start a chat at all.
-- Part 2 supplies the missing membership-scoped policy, but only where no
-- INSERT policy exists, so a live project that already has the dashboard
-- version is left exactly as it is. RLS itself is deliberately NOT enabled or
-- forced here: doing so on a database that has it off would tighten every read
-- on the table as a side effect, which is not what this migration is for.
--
-- Idempotent and re-runnable: the policy is dropped and recreated by name, the
-- helper function is only created if it is absent, and the conversations policy
-- is guarded on `to_regclass` and `pg_policies`.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. The Cloudinary ownership helper.
--
-- 202609070001 §S6 installs this, and this migration needs it (step 2). Rather
-- than assume every deployment has reached that migration, create it if it is
-- missing — same body, same semantics: a null URL passes (nothing attached),
-- a non-Cloudinary URL passes (legacy storage keys, the GIF providers' hosts),
-- and a Cloudinary URL must carry the owner's id as a path segment, which is
-- the `whisper/<kind>/<owner>/…` convention every upload flow follows.
-- ---------------------------------------------------------------------------

do $$
begin
  if to_regprocedure('public.cloudinary_asset_owned_by(text, uuid)') is null then
    execute $sql$
      create function public.cloudinary_asset_owned_by(url text, owner uuid)
      returns boolean
      language sql
      immutable
      set search_path = public
      as $body$
        select url is null
            or url not like 'https://res.cloudinary.com/%'
            or (owner is not null and position('/' || owner::text || '/' in url) > 0);
      $body$;
    $sql$;
    raise notice 'cloudinary_asset_owned_by was absent; created it (202609070001 §S6 shape).';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. The send policy: one hundred messages, any shape, capped at 500 characters.
--
-- The ownership predicates sit OUTSIDE the arms, not inside one of them, for
-- two reasons. They belong to both arms (an unlocked sender must not reference
-- another user's asset either), and that is where 202609070001 had them before
-- 202609170001 replaced that policy and silently dropped them.
--
-- Grant-wise this changes nothing: the column-level rules on `direct_messages`
-- are unchanged, and both `authenticated` and `service_role` already write this
-- table through their own paths.
-- ---------------------------------------------------------------------------

drop policy if exists "Conversation members can send direct messages" on public.direct_messages;
drop policy if exists "Conversation members can send unlocked direct messages" on public.direct_messages;

create policy "Conversation members can send direct messages"
  on public.direct_messages
  for insert
  with check (
    auth.uid() = sender_id
    and public.cloudinary_asset_owned_by(media_url, auth.uid())
    and public.cloudinary_asset_owned_by(image_path, auth.uid())
    and (
      -- Unlocked (40 coins, permanent): every shape, every length.
      public.can_send_direct_message(conversation_id, sender_id)
      or (
        -- Free: the first 100 messages in the conversation, text and
        -- attachments alike.
        public.can_send_free_message(conversation_id, sender_id)
        and public.free_messages_remaining(conversation_id, sender_id) > 0
        and char_length(coalesce(content, '')) <= 500
        and (
          -- but the row has to carry something. This is the clause that used to
          -- be `char_length(...) between 1 and 500`, which refused an
          -- attachment whose sender left the caption empty.
          char_length(coalesce(content, '')) >= 1
          or media_url is not null
          or image_path is not null
          or audio_path is not null
        )
      )
    )
  );

grant execute on function public.cloudinary_asset_owned_by(text, uuid) to authenticated;

comment on table public.direct_messages is
  'Free tier: the first 100 messages a user sends in a conversation are free in any shape - text up to 500 characters, a photo, or a voice note (each attachment still pays its own coin price through its RPC). Message #101, an uncapped length, and unlimited media are the 40-coin conversation unlock.';

-- ---------------------------------------------------------------------------
-- 3. Opening a thread, for a database that never had the dashboard policy.
--
-- `auth.uid() in (user_a, user_b)` is the whole predicate: you may create a
-- conversation you are in. You cannot create one between two other people, and
-- the unique index on (user_a, user_b) from 202607100001 is what stops a user
-- from minting duplicate threads with the same person. Whether the pair may
-- *talk* is not decided here — the `direct_messages` policy above decides it,
-- on friendship, blocks and bans.
--
-- The table-level INSERT grant is restated because a policy is not an
-- permission: on a database whose default privileges were rebuilt without it,
-- the write fails on privileges rather than RLS and reads as a mystery.
-- ---------------------------------------------------------------------------

do $$
begin
  if to_regclass('public.conversations') is null then
    raise notice 'public.conversations is absent; thread-creation policy skipped.';
    return;
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'conversations' and cmd = 'INSERT'
  ) then
    raise notice 'public.conversations already carries an INSERT policy; left as the deployment has it.';
    return;
  end if;

  execute 'grant insert on table public.conversations to authenticated';
  execute $pol$
    create policy "Conversation members can create their own thread"
      on public.conversations
      for insert
      with check (auth.uid() in (user_a, user_b))
  $pol$;
  raise notice 'public.conversations: added the membership-scoped INSERT policy both clients depend on.';
end $$;

commit;
