-- ============================================================================
-- 202610190001_repair_direct_message_send_policy.sql
--
-- THE SEND GATE, GUARANTEED.
--
-- WHY THIS EXISTS
--
-- Sending a chat message on BOTH clients is a direct, client-side INSERT into
-- `public.direct_messages` (web app/chat/[conversationId]/page.tsx
-- `deliverMessage`; native whisper-native/lib/dms.ts `sendMessage` and the
-- outbox). There is no API route and no RPC in between: when the database
-- refuses that insert, every client in the product shows the same failure at
-- the same moment — "Couldn't send / Retry" on web, a failed or forever-queued
-- bubble on native — while every READ keeps working, because the insert
-- policy is evaluated only on writes.
--
-- `direct_messages` is one of the four dashboard-era tables whose policies
-- live only in the live database (supabase/scripts/rls-audit.sql), and the
-- canonical INSERT policy has since been recreated by migration — most
-- recently by 202610180001_free_tier_is_one_hundred_messages. That migration
-- shipped in a folder containing TWO files with the version 202610180001
-- (this repo's notification_dispatch_idempotency migration shared it; it now
-- lives at version 202610180003).
-- `supabase db push` tracks applied migrations BY VERSION: whichever of the
-- two was applied first owns the version slot, and the other is then treated
-- as already applied and silently skipped on every later push. A project
-- whose push history ran the dispatch file first has therefore never received
-- the policy file — and a database restored, forked or edited in the dashboard
-- can end up with a stale insert policy or with none at all. With RLS enabled
-- and no permissive INSERT policy, every client insert is refused with
-- "new row violates row-level security policy", which is exactly the
-- both-clients-cannot-send symptom.
--
-- WHAT THIS DOES
--
--   1. creates the Cloudinary ownership helper when absent;
--   2. fails LOUDLY if any gate function the policy needs is missing, instead
--      of creating a policy that references nothing;
--   3. restores the table-level INSERT grant to `authenticated` when a rebuild
--      or a revoke took it (a policy is not a permission);
--   4. drops and recreates the canonical insert policy, verbatim from
--      202610180001 — drop-by-name first, so a re-run is a no-op reset;
--   5. asserts the end state: at least one INSERT policy and the insert grant.
--      Assert, do not hope — the same discipline as 202610140004.
--
-- Extra dashboard-era permissive policies with other names are left in place
-- on purpose: permissive policies OR, so they can only widen, never refuse.
--
-- Idempotent and re-runnable. Nothing here touches balances, history,
-- friendships or unlocks.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. The ownership helper the policy calls.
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
    raise notice 'cloudinary_asset_owned_by was absent; created it.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. The gate functions must exist. A database without them has no send gate
--    at all, and a policy that references a missing function would fail at
--    evaluation time — i.e. at someone's send tap. Stop here instead.
-- ---------------------------------------------------------------------------

do $$
declare
  v_missing text;
begin
  if to_regclass('public.direct_messages') is null then
    raise notice 'public.direct_messages absent; gate check skipped.';
    return;
  end if;

  select string_agg(name, ', ') into v_missing
  from (
    values
      ('can_send_direct_message', to_regprocedure('public.can_send_direct_message(uuid, uuid)')),
      ('can_send_free_message',   to_regprocedure('public.can_send_free_message(uuid, uuid)')),
      ('free_messages_remaining', to_regprocedure('public.free_messages_remaining(uuid, uuid)'))
  ) as g(name, oid)
  where oid is null;

  if v_missing is not null then
    raise exception
      'direct_messages send gate: missing function(s): %. Apply the migrations that define them (202609090002, 202609170001, 202609190005) before this repair.',
      v_missing;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Grants: execute on everything the policy expression calls, and the
--    table-level INSERT the policy alone cannot substitute for.
-- ---------------------------------------------------------------------------

grant execute on function public.cloudinary_asset_owned_by(text, uuid) to authenticated;
grant execute on function public.can_send_direct_message(uuid, uuid) to authenticated, service_role;
grant execute on function public.can_send_free_message(uuid, uuid) to authenticated, service_role;
grant execute on function public.free_messages_remaining(uuid, uuid) to authenticated, service_role;

do $$
begin
  if to_regclass('public.direct_messages') is null then
    return;
  end if;
  if not exists (
    select 1 from information_schema.role_table_grants
     where table_schema = 'public'
       and table_name = 'direct_messages'
       and grantee = 'authenticated'
       and privilege_type = 'INSERT'
  ) then
    execute 'grant insert on table public.direct_messages to authenticated';
    raise notice 'direct_messages: the authenticated INSERT grant was missing; restored.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. The canonical insert policy, verbatim from 202610180001 §2.
-- ---------------------------------------------------------------------------

do $$
begin
  if to_regclass('public.direct_messages') is null then
    raise notice 'public.direct_messages absent; send policy skipped.';
    return;
  end if;

  drop policy if exists "Conversation members can send direct messages" on public.direct_messages;
  drop policy if exists "Conversation members can send unlocked direct messages" on public.direct_messages;

  execute $pol$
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
            -- attachments alike, capped at 500 characters, carrying something.
            public.can_send_free_message(conversation_id, sender_id)
            and public.free_messages_remaining(conversation_id, sender_id) > 0
            and char_length(coalesce(content, '')) <= 500
            and (
              char_length(coalesce(content, '')) >= 1
              or media_url is not null
              or image_path is not null
              or audio_path is not null
            )
          )
        )
      )
  $pol$;
  raise notice 'direct_messages: canonical insert policy (re)created.';
end $$;

-- ---------------------------------------------------------------------------
-- 5. Assert the end state.
-- ---------------------------------------------------------------------------

do $$
declare
  v_policies int;
  v_grant int;
begin
  if to_regclass('public.direct_messages') is null then
    return;
  end if;

  select count(*) into v_policies
    from pg_policies
   where schemaname = 'public' and tablename = 'direct_messages' and cmd = 'INSERT';

  select count(*) into v_grant
    from information_schema.role_table_grants
   where table_schema = 'public'
     and table_name = 'direct_messages'
     and grantee = 'authenticated'
     and privilege_type = 'INSERT';

  if v_policies = 0 then
    raise exception 'direct_messages still has no INSERT policy after the repair';
  end if;
  if v_grant = 0 then
    raise exception 'direct_messages still lacks the authenticated INSERT grant after the repair';
  end if;

  raise notice 'direct_messages send gate verified: % insert policy row(s), insert grant present', v_policies;
end $$;

commit;
