-- ============================================================================
-- RLS / grant health check for the tables whose policies are NOT in this repo.
--
-- READ-ONLY. Paste it into the Supabase SQL editor and run it. It writes
-- nothing, creates nothing, and changes no privilege — it only reads catalogs.
--
-- WHY IT EXISTS
--
-- AUDIT 2026-10-06 §5 could verify every table created under
-- supabase/migrations/: 46 of them, all with `enable row level security`, and
-- the 13 that carry no policy at all are server-only tables where RLS with no
-- policy means deny-everyone, which is correct.
--
-- It could not verify `profiles`, `messages`, `direct_messages` or
-- `conversations`. Those four hold the product's most sensitive data —
-- recovery-phrase hashes, anonymous-whisper sender context, private threads —
-- and they were built in the Supabase dashboard before this migrations folder
-- existed, so their policies live only in the live database. Nothing in the
-- repository states them, and two migrations depend on them by assumption:
-- 202609100003 says outright that "the existing recipient RLS policy requires
-- auth.uid()", and 202609070001 §S9 re-asserts conversation membership inside
-- unread_message_counts() precisely because "the definer skips RLS".
--
-- That is not a vulnerability by itself. It is an unverifiable one, which is
-- worse to leave alone: a policy edited in the dashboard, or a database
-- rebuilt from these migrations alone, would silently change who can read
-- whose messages and no test in this repository would notice.
--
-- So this script is the check the repo cannot make. Run it after any dashboard
-- change to those four tables, and after restoring or forking a database.
--
-- READING THE OUTPUT
--
--   PASS  the expectation holds
--   FAIL  it does not — the detail column says what was found
--   SKIP  the object is absent, so the check does not apply
--
-- Every FAIL below is a real problem. The expectations are the ones the
-- migrations already assume, so a FAIL means the live database and the code
-- disagree.
-- ============================================================================

with expectations(table_name, note) as (
  values
    ('profiles',       'recovery-phrase hash, phone, email, admin flag'),
    ('messages',       'anonymous whispers + paid sender hints'),
    ('direct_messages','private 1:1 threads'),
    ('conversations',  'thread membership; the gate every DM policy joins to'),
    ('coins',          'wallet balances bought with real money'),
    ('coin_transactions', 'the coin ledger'),
    ('notifications',  'per-user inbox rows'),
    ('admin_actions',  'privileged-action audit trail')
)

-- 1. RLS must be on for every table that holds someone's data.
select
  '1. row level security enabled' as check_name,
  e.table_name,
  case
    when c.oid is null then 'SKIP'
    when c.relrowsecurity then 'PASS'
    else 'FAIL'
  end as status,
  coalesce(e.note, '') as detail
from expectations e
left join pg_class c on c.oid = to_regclass('public.' || e.table_name)

union all

-- 2. A table with RLS on and no policy denies everything, which is right for a
--    server-only table and catastrophic for one the app reads from a browser.
--    `profiles`, `messages`, `direct_messages` and `conversations` are read by
--    clients, so zero policies on any of them is a FAIL, not a PASS.
select
  '2. client-readable tables have at least one policy',
  e.table_name,
  case
    when c.oid is null then 'SKIP'
    when e.table_name in ('coins','coin_transactions','notifications','admin_actions') then 'SKIP'
    when exists (select 1 from pg_policy p where p.polrelid = c.oid) then 'PASS'
    else 'FAIL'
  end,
  case
    when e.table_name in ('coins','coin_transactions','notifications','admin_actions')
      then 'covered by its own policy checks in supabase/migrations'
    else 'no policy at all — every client read returns zero rows, or RLS is off'
  end
from expectations e
left join pg_class c on c.oid = to_regclass('public.' || e.table_name)

union all

-- 3. `messages` must have a SELECT policy scoped to the recipient. This is the
--    assumption 202609100003 states in words and relies on for the anon grant.
select
  '3. messages SELECT policy is recipient-scoped',
  'messages',
  case
    when to_regclass('public.messages') is null then 'SKIP'
    when exists (
      select 1 from pg_policy p
      where p.polrelid = 'public.messages'::regclass
        and p.polcmd in ('r', '*')
        and pg_get_expr(p.polqual, p.polrelid) like '%recipient_id%'
    ) then 'PASS'
    else 'FAIL'
  end,
  coalesce(
    (select string_agg(distinct pg_get_expr(p.polqual, p.polrelid), ' | ')
     from pg_policy p
     where p.polrelid = 'public.messages'::regclass and p.polcmd in ('r','*')),
    'no SELECT policy found'
  )

union all

-- 4. `direct_messages` must have a SELECT policy that joins to conversation
--    membership. 202609070001 §S9 re-asserts exactly this predicate inside
--    unread_message_counts() because the definer function skips RLS; the
--    policy has to say the same thing.
select
  '4. direct_messages SELECT policy is membership-scoped',
  'direct_messages',
  case
    when to_regclass('public.direct_messages') is null then 'SKIP'
    when exists (
      select 1 from pg_policy p
      where p.polrelid = 'public.direct_messages'::regclass
        and p.polcmd in ('r', '*')
        and pg_get_expr(p.polqual, p.polrelid) ~ '(sender_id|recipient_id|conversation)'
    ) then 'PASS'
    else 'FAIL'
  end,
  coalesce(
    (select string_agg(distinct pg_get_expr(p.polqual, p.polrelid), ' | ')
     from pg_policy p
     where p.polrelid = 'public.direct_messages'::regclass and p.polcmd in ('r','*')),
    'no SELECT policy found'
  )

union all

-- 5. `profiles` must have a policy that limits a reader to their own row (or to
--    public display columns). A bare `using (true)` here would expose phone
--    numbers and the recovery-phrase hash of every account.
select
  '5. profiles SELECT policy is not using(true)',
  'profiles',
  case
    when to_regclass('public.profiles') is null then 'SKIP'
    when exists (
      select 1 from pg_policy p
      where p.polrelid = 'public.profiles'::regclass
        and p.polcmd in ('r', '*')
        and btrim(pg_get_expr(p.polqual, p.polrelid)) = 'true'
    ) then 'FAIL'
    when exists (
      select 1 from pg_policy p
      where p.polrelid = 'public.profiles'::regclass and p.polcmd in ('r','*')
    ) then 'PASS'
    else 'FAIL'
  end,
  coalesce(
    (select string_agg(distinct pg_get_expr(p.polqual, p.polrelid), ' | ')
     from pg_policy p
     where p.polrelid = 'public.profiles'::regclass and p.polcmd in ('r','*')),
    'no SELECT policy found'
  )

union all

-- 6. The recovery-phrase hash must be unreadable by client roles. This is the
--    column-level REVOKE from 202609100002; it is the last line of defence
--    behind the PBKDF2 hash in lib/recoveryPhrase.ts.
select
  '6. profiles.recovery_phrase_hash revoked from client roles',
  'profiles',
  case
    when not exists (
      select 1 from information_schema.columns
      where table_schema='public' and table_name='profiles'
        and column_name='recovery_phrase_hash'
    ) then 'SKIP'
    when has_column_privilege('authenticated','public.profiles','recovery_phrase_hash','SELECT')
      or has_column_privilege('anon','public.profiles','recovery_phrase_hash','SELECT')
    then 'FAIL'
    else 'PASS'
  end,
  '202609100002 revokes it; a FAIL means a later GRANT or a rebuilt schema put it back'

union all

-- 7. The seven anonymous-sender columns on `messages` must stay revoked. They
--    are the entire premise of an anonymous-whisper product; 202609070001 §S2
--    revoked them and paid access goes through whisper_hints_for().
select
  '7. messages sender-identity columns revoked from client roles',
  'messages',
  case
    when to_regclass('public.messages') is null then 'SKIP'
    when exists (
      select 1
      from (values
        ('sender_country'),('sender_state'),('sender_city'),('sender_device'),
        ('sender_username'),('sender_email_name'),('sender_user_id')
      ) as col(name)
      where exists (
        select 1 from information_schema.columns c
        where c.table_schema='public' and c.table_name='messages'
          and c.column_name = col.name
      )
      and (
        has_column_privilege('authenticated','public.messages',col.name,'SELECT')
        or has_column_privilege('anon','public.messages',col.name,'SELECT')
      )
    ) then 'FAIL'
    else 'PASS'
  end,
  '202609070001 §S2 + 202609100002 revoke them; paid reads use whisper_hints_for()'

union all

-- 8. The coin wallet must not be writable by clients. This is the regression
--    guard for AUDIT 2026-10-06 §5: the pre-202610060003 "Users can insert own
--    coins row" policy let any signed-in user insert their own balance.
--    tests/sql/coin-rls.check.mjs proves the exploit and the fix; this checks
--    the LIVE database, where the exploit was reachable.
select
  '8. coins not writable by client roles (AUDIT 2026-10-06 §5)',
  'coins',
  case
    when to_regclass('public.coins') is null then 'SKIP'
    when has_table_privilege('authenticated','public.coins','INSERT')
      or has_table_privilege('authenticated','public.coins','UPDATE')
      or has_table_privilege('authenticated','public.coins','DELETE')
      or has_table_privilege('anon','public.coins','INSERT')
    then 'FAIL'
    else 'PASS'
  end,
  'apply supabase/migrations/202610060003_coin_wallet_client_write_revocation.sql'

union all

-- 9. No leftover client-writable INSERT policy on the wallet.
select
  '9. coins carries no INSERT policy',
  'coins',
  case
    when to_regclass('public.coins') is null then 'SKIP'
    when exists (
      select 1 from pg_policy p
      where p.polrelid = 'public.coins'::regclass and p.polcmd in ('a','*')
    ) then 'FAIL'
    else 'PASS'
  end,
  coalesce(
    (select string_agg(p.polname, ', ') from pg_policy p
     where p.polrelid = 'public.coins'::regclass and p.polcmd in ('a','*')),
    'none'
  )

union all

-- 10. The admin audit trail must be SELECT-only for admins and closed to
--     everyone else. 202610060002 defines it; this confirms it survived.
select
  '10. admin_actions readable only by an allowlisted admin',
  'admin_actions',
  case
    when to_regclass('public.admin_actions') is null then 'SKIP'
    when exists (
      select 1 from pg_policy p
      where p.polrelid = 'public.admin_actions'::regclass
        and pg_get_expr(p.polqual, p.polrelid) like '%app.admin_emails%'
    )
    and not exists (
      select 1 from pg_policy p
      where p.polrelid = 'public.admin_actions'::regclass and p.polcmd in ('a','w','d','*')
    )
    then 'PASS'
    else 'FAIL'
  end,
  '202610060002_admin_actions.sql: SELECT-only, JWT email vs app.admin_emails, DML revoked'

order by 1, 2;
