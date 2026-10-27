-- ============================================================================
-- 202609170002_verification_apply_ambiguous_column_fix.sql
--
-- THE BUG THIS FILE FIXES
--
-- Applying for verification has never worked. `purchase_verification_application`
-- (202609160001) declared its parameter as `user_id`, and then referenced it
-- unqualified next to columns that carry the same name:
--
--     update public.coins
--        set balance = balance - 40
--      where user_id = user_id      -- <- parameter or column?
--
-- PL/pgSQL's default `variable_conflict` setting is `error`, so Postgres
-- refuses the statement outright:
--
--     ERROR:  column reference "user_id" is ambiguous   (SQLSTATE 42702)
--
-- The whole transaction aborts, so nothing is charged and no application row
-- is written — every user who tapped "Apply & Pay 40 Coins" got the route's
-- generic 500 copy ("Your application could not be submitted. You have not
-- been charged.") and a verification queue that could never contain anything.
--
-- The same latent ambiguity sat in the `verification_applications`,
-- `coin_transactions` and `notifications` inserts, which all use the bare
-- parameter in a VALUES list.
--
-- THE FIX
--
-- Rename the parameter to `target_user` — the convention every other definer
-- function in this schema already follows (see `ensure_coin_wallet(target_user)`
-- and `user_is_verified(target)`) — and alias every table in the statements so
-- no reference is ever bare. The signature stays `(uuid)`, so the argument
-- type is unchanged; only the *name* the caller must send moves, and
-- app/api/verification/apply/route.ts moves with it in the same commit.
--
-- Dropped rather than replaced: `create or replace` cannot rename an argument,
-- so leaving the old `(user_id uuid)` function in place would create a second
-- overload with an identical argument list. PostgREST resolves functions by
-- argument names for RPC calls and refuses to guess between two candidates
-- (PGRST203), which would trade one broken endpoint for another.
--
-- Idempotent and additive. Safe to re-run.
-- ============================================================================

begin;

drop function if exists public.purchase_verification_application(uuid);

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'purchase_verification_application'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.purchase_verification_application(target_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_application_id uuid;
  v_balance integer;
begin
  -- The caller may only buy a review for THEMSELVES. The parameter exists so
  -- the route can be explicit; it is never trusted — it must equal the
  -- validated session's user id.
  if auth.uid() is null or auth.uid() <> target_user then
    return jsonb_build_object('success', false, 'error', 'unauthorized');
  end if;

  if not exists (select 1 from public.profiles p where p.id = target_user) then
    return jsonb_build_object('success', false, 'error', 'user_not_found');
  end if;

  -- Locked for the duration of the transaction: two racing "Apply & Pay" taps
  -- serialize here instead of both reading "no pending application".
  perform 1 from public.profiles p where p.id = target_user for update;

  if public.user_is_verified(target_user) then
    return jsonb_build_object('success', false, 'error', 'already_verified');
  end if;

  if exists (
    select 1 from public.verification_applications a
    where a.user_id = target_user and a.status = 'pending'
  ) then
    return jsonb_build_object('success', false, 'error', 'already_pending');
  end if;

  perform public.ensure_coin_wallet(target_user);

  -- Every reference is qualified: `c.balance` and `c.user_id` are the columns,
  -- `target_user` is the parameter. There is nothing left for the compiler to
  -- guess at.
  update public.coins c
     set balance = c.balance - 40, updated_at = now()
   where c.user_id = target_user and c.balance >= 40
  returning c.balance into v_balance;

  if v_balance is null then
    return jsonb_build_object('success', false, 'error', 'insufficient_coins');
  end if;

  insert into public.verification_applications (user_id, status, amount_paid)
  values (target_user, 'pending', 40)
  returning id into v_application_id;

  insert into public.coin_transactions (user_id, transaction_type, amount, description, metadata)
  values (target_user, 'spend', -40, 'Verification application',
          jsonb_build_object('application_id', v_application_id));

  insert into public.notifications (user_id, type, title, body, source_id)
  values (
    target_user,
    'verification',
    'Verification application submitted',
    'Your verification application has been submitted and is awaiting review by Whisper Officials.',
    v_application_id
  )
  on conflict do nothing;

  return jsonb_build_object(
    'success', true,
    'application_id', v_application_id,
    'status', 'pending',
    'balance', v_balance
  );
end;
$$;

comment on function public.purchase_verification_application(uuid) is
  'Deducts exactly 40 coins and opens a pending verification application, atomically. Grants nothing: the badge stays off until a Whisper Official approves it.';

-- Same grants as before: the purchase is reachable by a signed-in user and by
-- server routes, never by an anonymous caller.
revoke all on function public.purchase_verification_application(uuid) from public, anon;
grant execute on function public.purchase_verification_application(uuid) to authenticated, service_role;

commit;
