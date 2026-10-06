-- ===========================================================================
-- SECURITY AUDIT 2026-10-06, section 5 (database RLS): a signed-in user can
-- mint their own coin balance with one PostgREST insert.
--
-- THE HOLE
--
-- 202607080001_whisper_coins.sql created this policy:
--
--   create policy "Users can insert own coins row" on public.coins
--     for insert with check (auth.uid() = user_id);
--
-- `with check` constrains WHOSE row the caller may write. It says nothing
-- about WHAT the row may contain — and `coins.balance` is an ordinary integer
-- column with a single `check (balance >= 0)` constraint. So the policy
-- authorises exactly the statement below, from any browser or app holding an
-- ordinary access token:
--
--   await supabase.from("coins").insert({ user_id: myId, balance: 999999 });
--
-- Verified against a real Postgres (PGlite) before this migration was written:
-- the insert is accepted and the caller's own subsequent
-- `select balance from coins` reads 999999 back. tests/sql/coin-rls.check.mjs
-- runs that attack in both directions and is the regression guard.
--
-- WHY IT IS NOT ALREADY MITIGATED
--
--   * `coins.user_id` is the primary key, so the attack lands only while the
--     caller has no wallet row yet. That is every account between signup and
--     its first coin surface: nothing in these migrations provisions a wallet
--     on signup (`handle_new_user` does not exist here), `ensure_coin_wallet`
--     is called lazily from inside the spend RPCs, and a new user reaches the
--     Premium page before any of them run. It is a race the attacker chooses
--     the timing of, not one they have to win by luck.
--   * `purchase_whisper_coins` — the other free-coin path — was revoked from
--     client roles by 202609070001 §S1. This policy is the same class of bug
--     through a different door, and that migration did not reach it.
--   * Coins are not a vanity number. They are bought with real money through
--     Paystack and spent on chat unlocks (40), sender reveals (40), view-once
--     photos (10) and verification (100). A free balance is a free product.
--
-- WHY NOTHING LEGITIMATE BREAKS
--
-- No client writes to these tables: there is not one `.from("coins").insert`
-- or `.from("coin_transactions").insert` in app/, components/, lib/ or
-- whisper-native/. Every balance read is a `select("balance")`.
--
-- Every function that writes them is SECURITY DEFINER — all twenty-two of
-- them, verified across every migration (ensure_coin_wallet,
-- spend_coins_for_image, spend_coins_for_voice_note, debit_whisper_coins,
-- refund_whisper_coins, refund_whisper_coins_for, credit_verified_payment,
-- transfer_whisper_coins, admin_grant_coins, whisper_check_in,
-- whisper_touch_streak, unlock_chat_with_coins, unlock_hint_with_coins,
-- reveal_sender_with_coins, purchase_verification_application,
-- expire_verifications, accept_friend_request, connect_with_foreigner,
-- send_voice_note, purchase_whisper_coins and the two admin_grant_coins
-- overloads). A definer function runs as its owner, and a table owner's
-- privileges cannot be revoked, so all of them keep working untouched. RLS
-- does not apply to them either, which is why `ensure_coin_wallet` can still
-- provision a wallet with no INSERT policy present.
--
-- WHAT THIS DOES
--
--   1. Drops the INSERT policy on `coins`. Provisioning is `ensure_coin_wallet`
--      — a definer function that already refuses to act on anyone but the
--      caller, which is a stronger guarantee than the policy it replaces.
--   2. Revokes INSERT / UPDATE / DELETE on the four money tables from PUBLIC,
--      anon and authenticated. SELECT is untouched, so every existing balance
--      read keeps working, and the row-level SELECT policies stay exactly as
--      they were.
--   3. Restates the service-role grant, so a future change to the project's
--      default privileges cannot lock the server routes out of the wallet.
--
-- The three sibling tables get the revoke as defence in depth rather than as a
-- fix: `coin_transactions`, `chat_unlocks` and `anonymous_sender_reveals`
-- already have SELECT-only policies, so RLS denies a client write today. They
-- are revoked explicitly because a dropped or loosened policy is one bad
-- migration away, and a ledger a client can append to is worth closing off
-- while the cost is zero.
--
-- Idempotent: guarded on to_regclass and drop-if-exists, safe to re-run.
--
-- ROLLBACK
--   drop the revokes (grant insert, update, delete back to anon, authenticated)
--   and re-create the policy verbatim from 202607080001. Do not: this restores
--   free coin minting.
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. `coins`: no client write at all
-- ---------------------------------------------------------------------------

do $$
begin
  if to_regclass('public.coins') is null then
    raise notice 'coins table is not present; wallet write revocation skipped.';
    return;
  end if;

  /* The policy is dropped before the revoke so a reader of pg_policies on a
     patched database sees the truth: there is no client write path here, and
     the reason is the grant, not a policy someone has to find. */
  execute 'drop policy if exists "Users can insert own coins row" on public.coins';

  /* PUBLIC as well as the two named roles: a grant to PUBLIC is not covered by
     a revoke from anon/authenticated, and Supabase's default privileges have
     changed shape before. All three, explicitly, every time. */
  execute 'revoke insert, update, delete on table public.coins from public, anon, authenticated';

  /* Keep the read the app depends on, and say so here rather than relying on
     whatever the base schema granted. The row-level SELECT policy from
     202607080001 is what limits a reader to their own balance. */
  execute 'grant select on table public.coins to anon, authenticated';
  execute 'grant all on table public.coins to service_role';

  raise notice 'coins: client INSERT/UPDATE/DELETE revoked; SELECT retained (own row, via RLS).';
end $$;

-- ---------------------------------------------------------------------------
-- 2. The ledger and the two paid-unlock tables: defence in depth
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['coin_transactions', 'chat_unlocks', 'anonymous_sender_reveals']
  loop
    if to_regclass('public.' || t) is null then
      raise notice '% is not present; write revocation skipped.', t;
      continue;
    end if;

    execute format('revoke insert, update, delete on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);

    raise notice '%: client INSERT/UPDATE/DELETE revoked; SELECT retained (own rows, via RLS).', t;
  end loop;
end $$;

commit;

comment on table public.coins is
  'Wallet balances. AUDIT 2026-10-06 §5 (202610060003): no client INSERT/UPDATE/DELETE. Balances move only through the SECURITY DEFINER coin RPCs, and wallets are provisioned by ensure_coin_wallet. The pre-202610060003 "Users can insert own coins row" policy let any signed-in user insert their own row with an arbitrary balance.';
