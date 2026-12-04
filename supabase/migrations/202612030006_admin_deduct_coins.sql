-- ===========================================================================
-- 202612030006 — the two support functions the console needs and the product
-- did not have: admin_deduct_coins, and admin_drop_auth_session.
--
-- WHY THIS IS A SIXTH MIGRATION
--
--   The brief says `admin-adjust-coins` "uses the existing credit/debit RPC"
--   and that finance may "grant/deduct". The credit half exists —
--   `admin_grant_coins` (202608190004), service-role only, capped at 1,000,000,
--   with a `grant` row in the ledger. The debit half does not: the only debit
--   function in the product is `debit_whisper_coins`, which requires
--   `auth.uid()` because it debits the caller's own wallet. A service-role
--   deduction has nowhere to go.
--
--   So this adds the mirror image, with the same shape, the same guards and
--   the same ledger conventions as the grant:
--
--     * refuses any call that carries a user JWT (`auth.uid() is not null`),
--       so a browser can never reach it;
--     * resolves the account by username, and refuses a case-only duplicate
--       rather than debiting whichever row the planner returned first;
--     * one guarded `update … where balance >= amount`, so two concurrent
--       deductions cannot take a wallet below zero;
--     * a `spend` row with a negative amount — the ledger's own vocabulary,
--       and the reason a reversal is visible as a reversal;
--     * 1,000,000 per call, the same ceiling as the grant.
--
--   Like the grant, the `deducted_by` argument is audit metadata and never
--   authorization: the thing being trusted is possession of the service role
--   key, and the console names the admin in `admin_actions` as well.
--
-- admin_drop_auth_session
--
--   `admin-login` verifies the password by calling GoTrue's password grant.
--   That is the only way to check a Supabase password, and it has a side
--   effect: GoTrue creates a real user session every time it succeeds. The
--   console must not leave those behind — the admin's own app sessions are
--   theirs, and an orphaned refresh token per login is a credential nobody
--   asked for. `signOut` cannot help: its `local` scope does not revoke
--   anything server-side and its `global` scope would sign the admin out of
--   the app on every console login.
--
--   So the login reads the `session_id` claim from the access token it just
--   received and deletes exactly that session, here. The user id is a second
--   condition so a forged or stale id can never delete somebody else's
--   session. This is the same shape as `revoke_user_sessions`
--   (202609100005), narrowed to one session.
--
-- IDEMPOTENT: drop-overloads guards, then create-or-replace.
-- ===========================================================================

begin;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_deduct_coins'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_deduct_coins(
  target_username text,
  coin_amount integer,
  deduct_note text default 'Admin deduction',
  deducted_by_user uuid default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  clean_username text := lower(btrim(coalesce(target_username, '')));
  matches integer;
  target uuid;
  new_balance integer;
begin
  -- The same one-statement security model as admin_grant_coins: a browser
  -- always carries a user JWT, so auth.uid() is non-null there and this
  -- refuses. It is null only for the service role, in a migration, and in the
  -- SQL editor.
  if auth.uid() is not null then
    raise exception 'admin_deduct_coins is server-side only; call the admin console';
  end if;

  if clean_username = '' then
    raise exception 'Enter a username.';
  end if;

  if coin_amount is null or coin_amount <= 0 then
    raise exception 'Enter a coin amount greater than zero.';
  end if;

  if coin_amount > 1000000 then
    raise exception 'A single deduction is capped at 1,000,000 coins.';
  end if;

  select count(*), min(id) into matches, target
  from public.profiles
  where lower(username) = clean_username;

  if matches = 0 then
    raise exception 'No user with the username @%.', clean_username;
  end if;

  if matches > 1 then
    raise exception 'More than one account matches @%. Resolve it in the dashboard.', clean_username;
  end if;

  -- Guarded: a wallet with no row, or with less than the amount, matches
  -- nothing and falls through to the refusal below. No wallet is created here
  -- — there is nothing to deduct from an account that never had one.
  update public.coins
     set balance = balance - coin_amount,
         updated_at = now()
   where user_id = target
     and balance >= coin_amount
  returning balance into new_balance;

  if new_balance is null then
    raise exception 'That account does not have enough coins.' using errcode = 'P0002';
  end if;

  insert into public.coin_transactions
    (user_id, transaction_type, amount, description, metadata)
  values (
    target,
    'spend',
    -coin_amount,
    coalesce(nullif(btrim(deduct_note), ''), 'Admin deduction'),
    jsonb_build_object(
      'deducted_by', deducted_by_user,
      'source', 'admin_console'
    )
  );

  return new_balance;
end;
$$;

revoke all on function public.admin_deduct_coins(text, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.admin_deduct_coins(text, integer, text, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- admin_drop_auth_session: delete ONE GoTrue session, by id, for one user.
-- ---------------------------------------------------------------------------
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_drop_auth_session'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_drop_auth_session(
  p_session_id uuid,
  p_user       uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_session_id is null or p_user is null then
    raise exception 'Invalid session' using errcode = '22023';
  end if;

  begin
    if to_regclass('auth.refresh_tokens') is not null then
      delete from auth.refresh_tokens
       where session_id = p_session_id
         and session_id in (select id from auth.sessions where user_id = p_user);
    end if;
    if to_regclass('auth.sessions') is not null then
      delete from auth.sessions
       where id = p_session_id
         and user_id = p_user;
    end if;
  exception when insufficient_privilege then
    raise warning 'admin_drop_auth_session: cannot write to the auth schema on this deployment; the console login leaves its short-lived GoTrue session behind.';
    return false;
  end;

  return true;
end;
$$;

revoke all on function public.admin_drop_auth_session(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_drop_auth_session(uuid, uuid) to service_role;

commit;

-- ===========================================================================
-- VERIFY, as `authenticated`, in the SQL editor
--
--   select public.admin_deduct_coins('someone', 10, 'test', null);   -- denied
--   select public.admin_drop_auth_session(gen_random_uuid(), gen_random_uuid());  -- denied
--
-- ROLLBACK
--   drop function if exists public.admin_drop_auth_session(uuid, uuid);
--   drop function if exists public.admin_deduct_coins(text, integer, text, uuid);
-- ===========================================================================
