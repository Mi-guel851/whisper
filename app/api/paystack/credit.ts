/**
 * The one place a gateway-verified Paystack transaction becomes coins.
 *
 * Three callers, one rule chain:
 *
 *   - /api/paystack/verify    — the browser callback path (the one the user
 *                               sees the result of);
 *   - /api/paystack/webhook   — the IPN path (the one that fires when Paystack
 *                               itself confirms the charge, whether or not the
 *                               app is alive);
 *   - /api/admin/payments/reconciliation — the controlled recovery path an
 *                               administrator runs for a charge that was paid
 *                               before this code existed.
 *
 * TWO KINDS OF PAYMENT, ONE SETTLEMENT
 *
 *   1. RECORDED (202611200001 and later). The server wrote a `coin_purchases`
 *      row before the checkout opened; owner, quantity, amount and currency are
 *      that row's. Settlement compares the gateway's numbers against it and
 *      calls `fulfill_coin_purchase`, which credits exactly once, atomically,
 *      and marks the row credited in the same transaction.
 *
 *   2. LEGACY. A reference from an older build, or a charge made before the
 *      purchase table existed: the owner comes from `metadata.user_id` or the
 *      reference itself, the quantity from metadata (or the reference), and the
 *      price is recomputed from the central rate. `credit_verified_payment` is
 *      the same idempotent wallet write as the recorded path, through the same
 *      primitive (202611200001 §3).
 *
 * Both paths end in `coin_credit_once`, so a reference can only ever credit
 * once — whichever path arrives first, however many times.
 *
 * This file is server-only: it reads env and speaks to Supabase.
 */

import { createClient } from "@supabase/supabase-js";
import { parseLegacyReference, paymentBelongsToUser } from "@/lib/paymentOwnership";
import { HARD_CAP_COIN_PURCHASE } from "@/lib/coins";
import {
  MASKED_EMAIL,
  claimedCoins,
  chargeRegion,
  validateTransactionAmount,
  verifiedPurchaseAmount,
  providerFee,
  type PaystackTransaction,
} from "@/lib/paystack/shared";
import {
  PurchaseError,
  fulfillCoinPurchase,
  getCoinPurchase,
  type CoinPurchase,
} from "@/lib/paystack/purchase";

export type CreditResult =
  | { ok: true; balance: number; coins: number; alreadyCredited: boolean }
  | { ok: false; status: number; error: string };

const fail = (status: number, error: string): CreditResult => ({ ok: false, status, error });

/**
 * Settle a charge the gateway has confirmed.
 *
 * `expectedUserId` is the account the caller believes owns the payment: the
 * verified session's user on /verify, or null on the webhook (where the HMAC is
 * the session and the purchase record — or the gateway's own metadata — names
 * the owner). It is an extra check, never the source of the owner.
 */
export async function settleGatewayPayment(
  tx: PaystackTransaction,
  reference: string,
  expectedUserId: string | null
): Promise<CreditResult> {
  if (tx.status !== "success") return fail(400, "Payment not successful");

  const currency = String(tx.currency || "").toUpperCase();
  if (currency !== "NGN") return fail(400, "Unsupported charge currency");

  const amount = Number(tx.amount);

  /* ---------------------------------------------------------------- *
   * 1. A server-created purchase record is the authority when it exists.
   * ---------------------------------------------------------------- */
  let purchase: CoinPurchase | null = null;
  try {
    purchase = await getCoinPurchase(reference);
  } catch (err) {
    if (err instanceof PurchaseError && err.code === "not_configured") {
      /* The migration is missing. Falling back to the legacy chain here would
         silently drop the price lock for a modern charge, so this is a loud,
         retryable failure instead. */
      console.error("[paystack] purchase records unavailable:", err.message);
      return fail(503, "Payment confirmation is temporarily unavailable");
    }
    console.error("[paystack] purchase lookup failed:", err instanceof Error ? err.message : err);
    return fail(503, "Payment confirmation is temporarily unavailable");
  }

  if (purchase) {
    if (expectedUserId && purchase.user_id !== expectedUserId) {
      return fail(403, "Payment does not belong to this account");
    }
    if (!verifiedPurchaseAmount(tx, purchase.amount_minor_units)) {
      return fail(400, "Amount mismatch");
    }

    try {
      const result = await fulfillCoinPurchase({
        reference,
        amountMinorUnits: amount,
        providerFees: providerFee(tx),
        feeAdjusted: amount !== purchase.amount_minor_units,
        currency,
        providerTransactionId: Number.isSafeInteger(Number(tx.id)) ? Number(tx.id) : null,
        providerChannel: typeof tx.channel === "string" ? tx.channel : null,
        providerPaidAt: typeof tx.paid_at === "string" ? tx.paid_at : null,
      });

      /* The database decided who was credited. If that is not the account the
         caller expected, something is deeply wrong — report it rather than
         claiming success for the wrong wallet. */
      if (expectedUserId && result.userId !== expectedUserId) {
        return fail(403, "Payment does not belong to this account");
      }

      return {
        ok: true,
        balance: result.balance,
        coins: result.coins,
        alreadyCredited: result.alreadyCredited,
      };
    } catch (err) {
      if (err instanceof PurchaseError) {
        if (err.status >= 500) {
          console.error("[paystack] fulfil failed:", err.code, err.message);
          return fail(err.status, "Failed to credit account");
        }
        return fail(err.status, err.message);
      }
      console.error("[paystack] fulfil threw:", err instanceof Error ? err.message : err);
      return fail(503, "Payment confirmation is temporarily unavailable");
    }
  }

  /* ---------------------------------------------------------------- *
   * 2. Legacy: no server-created record for this reference.
   * ---------------------------------------------------------------- */
  return settleVerifiedPayment(tx, reference, expectedUserId);
}

/**
 * The legacy settlement chain (references created before 202611200001, and
 * installed app builds that still generate their own reference).
 *
 * Kept exported and unchanged in behaviour so the historical reference shapes
 * keep redeeming, and so an old APK is not bricked by a backend deploy.
 */
export async function settleVerifiedPayment(
  tx: PaystackTransaction,
  reference: string,
  userId: string | null
): Promise<CreditResult> {
  if (tx.status !== "success") return fail(400, "Payment not successful");

  /* The gateway-verified transaction, not the request body, binds the payer. */
  if (!paymentBelongsToUser(tx as never, reference, userId ?? "")) {
    return fail(403, "Payment does not belong to this account");
  }

  const currency = String(tx.currency || "").toUpperCase();
  if (currency !== "NGN") return fail(400, "Unsupported charge currency");

  const legacy = parseLegacyReference(reference);
  const coins = claimedCoins(tx.metadata) ?? legacy?.coins ?? null;
  if (coins === null) return fail(400, "Missing coin amount metadata");

  /* A whole, positive quantity no larger than the hard per-payment ceiling.
     The product MINIMUM (100 coins, MIN_COIN_PURCHASE) is a checkout rule
     enforced when a purchase is opened and in both clients — it is deliberately
     NOT enforced here, because refusing a charge the buyer has already paid for
     is precisely the failure this work exists to end. Amount validation below
     is what stops a tampered quantity: the price is recomputed from the same
     central rate the checkout used. */
  if (!Number.isSafeInteger(coins) || coins <= 0 || coins > HARD_CAP_COIN_PURCHASE) {
    return fail(400, "Invalid coin amount");
  }

  /* The expected charge is recomputed from the central rate for the claimed
     quantity — never trusted from the client. */
  const amountValid = await validateTransactionAmount(chargeRegion(tx.metadata), coins, tx);
  if (!amountValid) return fail(400, "Amount mismatch");

  /* This Paystack account bills through one masked address. A legacy charge
     that named a different email is not one of ours. (Recorded purchases do
     not need this check: their owner is a row the server wrote, which is
     stronger than an email shared by every buyer.) */
  const email = typeof tx.customer?.email === "string" ? tx.customer.email : "";
  if (email !== MASKED_EMAIL) return fail(400, "Email mismatch");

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
    return fail(500, "Failed to credit account");
  }

  if (typeof newBalance !== "number" || !Number.isSafeInteger(newBalance) || newBalance < 0) {
    return fail(503, "Payment credit was not confirmed");
  }
  return { ok: true, balance: newBalance, coins, alreadyCredited: false };
}
