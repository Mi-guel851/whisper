-- ============================================================================
-- spend_coins_for_image(target_conversation_id uuid)
--
-- WHAT CHANGED, AND WHY
--
-- Both clients charge for a view-once photo before they write the row: the web
-- chat calls this RPC from app/chat/[conversationId]/page.tsx, and the native
-- chat calls it twice — whisper-native/lib/coins.ts (spendForImage) and
-- whisper-native/lib/dms.ts (sendPhotoMessage). The function itself was never
-- in a migration. It is only *named* in two comment blocks that list the coin
-- RPCs (202609080001, 202609080003), which is exactly how a function that
-- exists only in the original dashboard-built database survives a repo that
-- otherwise describes itself completely.
--
-- The result is an environment built from these migrations where a photo send
-- fails at the charge with PGRST202 — "function not found" — and the client
-- reports it as a missing deployment rather than a payment problem, because
-- that is what it is.
--
-- THE PRICE
--
-- 10 coins, the figure BOTH clients show before the tap: the web's
-- lib/coins.ts and whisper-native/lib/coins.ts each export
-- SEND_IMAGE_COST = 10, and both display it beside the attach control. The
-- price lives here as well so the number the user reads and the number the
-- wallet loses cannot drift apart — the rule 202609190005 states outright for
-- every other spend path.
--
-- WHAT IT DELIBERATELY IS NOT
--
-- A message sender. `send_voice_note` charges and inserts in one transaction
-- because a voice note is a storage path the database can validate; a photo is
-- a Cloudinary URL the client already holds after its own upload, and both
-- clients insert their `direct_messages` row with `image_path` and
-- `is_view_once = true` immediately after this returns. The clients accept the
-- one failure mode that ordering allows — a successful charge followed by a
-- refused insert — and report it to the user. The reverse order (insert, then
-- charge) would be worse: it would hand a photo to anyone whose balance was
-- short, and there is no way to un-send a view-once image.
--
-- MONEY RULES THIS SHARES WITH EVERY OTHER SPEND PATH
--
--   * the price lives in the function, never in a client's environment;
--   * the debit is conditional (balance >= cost), so a short wallet is refused
--     instead of being allowed to go negative;
--   * the ledger row is written in the same transaction as the debit, so the
--     balance and the history can never disagree;
--   * the wallet is created on demand, so a brand-new account can still pay.
--
-- Idempotent: `create or replace`, so re-running it is a no-op, which is what
-- lets it be applied to a database that already has the function from the
-- dashboard era (this then becomes the definition that wins).
-- ============================================================================

begin;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'spend_coins_for_image'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.spend_coins_for_image(target_conversation_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  image_cost constant integer := 10;
  current_balance integer;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if not public.is_conversation_participant(target_conversation_id) then
    raise exception 'Conversation not found';
  end if;

  perform public.ensure_coin_wallet(auth.uid());

  update public.coins
    set balance = balance - image_cost, updated_at = now()
  where user_id = auth.uid() and balance >= image_cost
  returning balance into current_balance;

  if current_balance is null then
    raise exception 'You need % coins to send a photo.', image_cost;
  end if;

  insert into public.coin_transactions (user_id, transaction_type, amount, description, metadata)
  values (
    auth.uid(), 'spend', -image_cost, 'Send photo',
    jsonb_build_object('conversation_id', target_conversation_id)
  );

  return current_balance;
end;
$$;

-- A client calls this as the signed-in user, never as an anonymous role.
grant execute on function public.spend_coins_for_image(uuid) to authenticated;

commit;
