/**
 * The one place a gateway-verified Paystack transaction becomes coins.
 *
 * Two callers, one rule chain:
 *
 *   - /api/paystack/verify — the browser callback path (the one the user
 *     sees the result of);
 *   - /api/paystack/webhook — the IPN path (the one that fires when Paystack
 *     itself confirms the charge, whether or not the app is alive).
 *
 * Both must run the SAME checks — ownership, currency, package, amount,
 * email — or one of them is a hole. The credit itself is idempotent at the
 * database (credit_verified_payment's reference guard), so the two paths
 * racing each other on the same payment credits exactly once: whichever
 * arrives second gets the current balance back, not a second ledger row.
 *
 * This file is server-only: it reads env and speaks to Supabase.
 */

import { createClient } from "@supabase/supabase-js";
import { paymentBelongsToUser } from "@/lib/paymentOwnership";
import { HARD_CAP_COIN_PURCHASE, isPurchasableCoinAmount, MIN_COIN_PURCHASE } from "@/lib/coins";
import {
  MASKED_EMAIL,
  claimedCoins,
  chargeRegion,
  validateAmount,
  type PaystackTransaction,
} from "@/lib/paystack/shared";

export type CreditResult =
  | { ok: true; balance: number; coins: number }
  | { ok: false; status: number; error: string };

/**
 * Settle a transaction the gateway has already told us about.
 *
 * `userId` is the expected owner: the verified session's user on the /verify
 * path, and the gateway's own metadata on the webhook path (where there is
 * no session — the HMAC is the session). Returns a structured result rather
 * than throwing so the callers can answer with the right status and the
 * webhook can ack (200) while logging a skip: a webhook that 500s on a
 * rejected payment makes Paystack retry forever.
 */
export async function settleVerifiedPayment(
  tx: PaystackTransaction,
  reference: string,
  userId: string | null
): Promise<CreditResult> {
  if (tx.status !== "success") {
    return { ok: false, status: 400, error: "Payment not successful" };
  }

  /* The gateway-verified transaction, not the request body, binds the payer. */
  if (!paymentBelongsToUser(tx as never, reference, userId ?? "")) {
    return { ok: false, status: 403, error: "Payment does not belong to this account" };
  }

  const currency = String(tx.currency || "").toUpperCase();
  if (currency !== "NGN") {
    return { ok: false, status: 400, error: "Unsupported charge currency" };
  }

  const coins = claimedCoins(tx.metadata);
  if (coins === null) {
    return { ok: false, status: 400, error: "Missing coin amount metadata" };
  }

  /* Custom-amount rule, enforced here rather than in the client. The PRODUCT
     rule is a minimum only: a MODERN checkout (one that names its owner in
     metadata.user_id) must claim a whole coin quantity of at least
     MIN_COIN_PURCHASE — there is no product maximum. The only ceiling is the
     HARD CAP: one payment cannot settle more than HARD_CAP_COIN_PURCHASE
     coins (credit_verified_payment's integer guard and Paystack's own
     per-transaction limit both sit there), so larger totals are split into
     multiple payments. Legacy charges — the reference-encoded checkouts from
     before custom amounts, which carry no metadata user_id — keep redeeming
     at their original amounts. */
  if (typeof tx.metadata?.user_id === "string") {
    if (!isPurchasableCoinAmount(coins)) {
      return {
        ok: false,
        status: 400,
        error: `Coin amount must be a whole number of at least ${MIN_COIN_PURCHASE.toLocaleString()}.`,
      };
    }
    if (coins > HARD_CAP_COIN_PURCHASE) {
      return {
        ok: false,
        status: 400,
        error: `A single payment can settle at most ${HARD_CAP_COIN_PURCHASE.toLocaleString()} coins — split a larger purchase into multiple payments.`,
      };
    }
  }

  /* The expected charge is recomputed from the central rate for the claimed
     quantity — never trusted from the client. */
  const amountValid = await validateAmount(chargeRegion(tx.metadata), coins, Number(tx.amount));
  if (!amountValid) {
    return { ok: false, status: 400, error: "Amount mismatch" };
  }

  /* This Paystack account bills through one masked address. A charge that
     named a different email is not one of ours. */
  const email = typeof tx.customer?.email === "string" ? tx.customer.email : "";
  if (email !== MASKED_EMAIL) {
    return { ok: false, status: 400, error: "Email mismatch" };
  }

  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  const { data: newBalance, error: creditError } = await supabaseAdmin.rpc(
    "credit_verified_payment",
    {
      target_user: userId,
      payment_reference: reference,
      currency_code: currency,
      amount_minor_units: Number(tx.amount),
      coin_amount: coins,
    }
  );

  if (creditError) {
    console.error("[paystack] credit error:", creditError.message);
    return { ok: false, status: 500, error: "Failed to credit account" };
  }

  if (typeof newBalance !== "number" || !Number.isSafeInteger(newBalance) || newBalance < 0) {
    return { ok: false, status: 503, error: "Payment credit was not confirmed" };
  }
  return { ok: true, balance: newBalance, coins };
}
