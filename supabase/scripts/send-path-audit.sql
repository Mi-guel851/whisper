-- ============================================================================
-- send-path-audit.sql — WHY DID A SEND FAIL? Read-only, paste into the SQL
-- editor of the LIVE project and run. Writes nothing.
--
-- Companion to rls-audit.sql. That script checks who may READ what; this one
-- checks the one write both clients perform with no server route in between:
-- the INSERT into public.direct_messages behind every chat message (web
-- app/chat/[conversationId]/page.tsx deliverMessage; native
-- whisper-native/lib/dms.ts sendMessage + outbox). When that insert is
-- refused, BOTH clients fail at once while every read keeps working — the
-- "Couldn't send on web and native" symptom.
--
-- READING THE OUTPUT
--   Section 1  the INSERT policies. ZERO rows = every client insert is
--              refused with "new row violates row-level security policy".
--              More than one is fine (permissive policies OR) as long as the
--              canonical one is present.
--   Section 2  the table-level grants. A policy is not a permission: without
--              INSERT for `authenticated` the write dies on privileges.
--   Section 3  the gate functions the policy calls, and whether
--              `authenticated` may execute them. A missing function makes the
--              policy evaluate to an error at send time.
--   Section 4  the triggers on the table. `direct_messages_sender_not_banned`
--              raises WH001 for a banned account; every AFTER trigger listed
--              here runs inside the sender's transaction and can roll it back
--              if it raises.
--   Section 5  which migration version slot the duplicated 202610180001 pair
--              took. `supabase db push` records applied migrations BY
--              VERSION; two files shared 202610180001 in this repository
--              (free_tier_is_one_hundred_messages and
--              notification_dispatch_idempotency, which now lives at version
--              202610180003), so whichever was pushed first owns the slot and
--              the other is silently skipped on every later push. The name
--              column says which one the project got.
--   Section 6  the per-pair probe: fill in the two uuids and it reports every
--              precondition of the insert policy for that sender/thread —
--              participation, block, ban, friendship, pending request, unlock,
--              free messages remaining. The first FALSE/missing row in it is
--              the reason the send was refused.
-- ============================================================================

-- 1. INSERT policies on direct_messages
select policyname, cmd, with_check
  from pg_policies
 where schemaname = 'public' and tablename = 'direct_messages' and cmd = 'INSERT';

-- 2. Table-level grants the client roles hold
select grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public'
   and table_name = 'direct_messages'
   and grantee in ('anon', 'authenticated')
 order by grantee, privilege_type;

-- 3. Gate functions: present, and executable by authenticated
select g.name,
       (g.oid is not null) as exists,
       case when g.oid is null then false
            else has_function_privilege('authenticated', g.oid, 'execute') end as authenticated_can_execute
  from (
    values
      ('can_send_direct_message', to_regprocedure('public.can_send_direct_message(uuid, uuid)')),
      ('can_send_free_message',   to_regprocedure('public.can_send_free_message(uuid, uuid)')),
      ('free_messages_remaining', to_regprocedure('public.free_messages_remaining(uuid, uuid)')),
      ('cloudinary_asset_owned_by', to_regprocedure('public.cloudinary_asset_owned_by(text, uuid)'))
  ) as g(name, oid);

-- 4. Triggers that run inside every message insert
select tg.tgname as trigger_name, p.proname as function_name,
       case tg.tgtype & 2 when 2 then 'BEFORE' else 'AFTER' end as timing
  from pg_trigger tg
  join pg_proc p on p.oid = tg.tgfoid
  join pg_class cl on cl.oid = tg.tgrelid
  join pg_namespace cn on cn.oid = cl.relnamespace
 where not tg.tgisinternal
   and cn.nspname = 'public'
   and cl.relname = 'direct_messages'
 order by tg.tgname;

-- 5. The duplicated version slot: which file owns 202610180001 in this project
select version, name
  from supabase_migrations.schema_migrations
 where version in ('202610180001', '202610180002', '202610180004', '202610190001')
 order by version;

-- 6. Per-pair probe. EDIT THE TWO UUIDS, then run.
with params as (
  select
    '00000000-0000-0000-0000-000000000000'::uuid as conv,   -- the conversation id
    '00000000-0000-0000-0000-000000000000'::uuid as sender  -- the user whose send failed
)
select
  (c.id is not null) as conversation_exists,
  (p.sender in (c.user_a, c.user_b)) as sender_is_participant,
  exists (select 1 from public.blocked_users b
           where (b.user_id = c.user_a and b.blocked_user_id = c.user_b)
              or (b.user_id = c.user_b and b.blocked_user_id = c.user_a)) as pair_blocked,
  public.user_is_banned(p.sender) as sender_banned,
  exists (select 1 from public.friends f
           where (f.user_id = p.sender and f.friend_id = (case when c.user_a = p.sender then c.user_b else c.user_a end))
              or (f.user_id = (case when c.user_a = p.sender then c.user_b else c.user_a end) and f.friend_id = p.sender)) as friendship_row,
  exists (select 1 from public.friend_requests r
           where r.status = 'pending' and r.sender_id = p.sender
             and r.receiver_id = (case when c.user_a = p.sender then c.user_b else c.user_a end)) as outgoing_pending_request,
  exists (select 1 from public.chat_unlocks u
           where u.user_id = p.sender and u.conversation_id = p.conv) as chat_unlocked,
  public.free_messages_remaining(p.conv, p.sender) as free_messages_remaining,
  public.can_send_free_message(p.conv, p.sender) as free_gate,
  public.can_send_direct_message(p.conv, p.sender) as unlocked_gate
  from params p
  left join public.conversations c on c.id = p.conv;
