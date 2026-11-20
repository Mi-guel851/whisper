/**
 * Shared Paystack rules — the single source of truth for the masked email
 * and the amount check, used by the client checkout, the /verify route and
 * the webhook. Keep this file import-safe on both sides: no Node-only APIs,
 * no env reads, no database.
 *
 * Why this file exists
 *
 * The verify route and the page each carried their own copy of the masked
 * email and (part of) the amount rule. Two copies of a money rule is a
 * future "Email mismatch" or "Amount mismatch" bug that only appears after
 * someone changes one side — the same drift class that killed the dead
 * relay default. One definition, three importers.
 */

import { basePriceForCoins, type ChargeRegion } from "@/lib/coins";
import { getLiveRatesPerUsd } from "@/lib/currency";

export type { ChargeRegion } from "@/lib/coins";

export const MASKED_EMAIL = "whisper.anonymous.app@gmail.com";

/** The transaction shape both the verify API and the IPN webhook carry. */
export type PaystackTransaction = {
  /** Paystack's numeric transaction id. Stored on the purchase record so a
   *  reconciliation run can match by id as well as by reference. */
  id?: unknown;
  reference?: unknown;
  status?: unknown;
  amount?: unknown;
  currency?: unknown;
  channel?: unknown;
  paid_at?: unknown;
  gateway_response?: unknown;
  metadata?: {
    coins?: unknown;
    region?: unknown;
    user_id?: unknown;
    [key: string]: unknown;
  } | null;
  customer?: { email?: unknown } | null;
};

/**
 * Does the amount actually paid (NGN, kobo) match the coin quantity the
 * charge claims?
 *
 * There are no packages any more: the expected amount is derived from the
 * CENTRAL RATE (`basePriceForCoins`, lib/coins.ts) applied to the claimed
 * coin quantity — the client never names a price, it names a quantity, and
 * the amount is recomputed here, server-side, from the same constants.
 *
 *   - NGN region: the charge is flat-priced (100 coins = ₦1,000 = 100,000
 *     kobo, i.e. exactly NGN_PER_100_COINS kobo per coin), so it must match
 *     exactly.
 *   - Foreign buyers: their $ price was converted to NGN at checkout, and
 *     the rate may have drifted by settlement time — a 5% band absorbs
 *     drift and still catches a tampered amount.
 *
 * `ngnPerUsd` is injectable: the routes pass undefined to fetch the live
 * rate, tests pass a fixed one so no network is involved.
 */
export async function validateAmount(
  region: ChargeRegion,
  coins: number,
  amountKobo: number,
  ngnPerUsd?: number
): Promise<boolean> {
  if (!Number.isSafeInteger(coins) || coins <= 0) return false;
  if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) return false;

  const base = basePriceForCoins(coins, region === "ngn");

  if (base.currency === "NGN") {
    // Flat ₦ pricing for Africa/India — must match exactly.
    return amountKobo === Math.round(base.amount * 100);
  }

  let ngn = ngnPerUsd;
  if (ngn === undefined) {
    const { rates } = await getLiveRatesPerUsd();
    ngn = rates.NGN ?? 1550;
  }
  const expectedKobo = Math.round(base.amount * ngn * 100);
  const tolerance = expectedKobo * 0.05;
  return Math.abs(amountKobo - expectedKobo) <= tolerance;
}

/**
 * The region a charge was made under, from the gateway's metadata. Absent
 * or malformed means "ngn" — the flat-priced default — never a guess that
 * widens the tolerance.
 */
export function chargeRegion(metadata: PaystackTransaction["metadata"]): ChargeRegion {
  return metadata?.region === "usd_via_ngn" ? "usd_via_ngn" : "ngn";
}

/** The coin quantity the charge claims, or null when the metadata carries no
 *  positive whole number. The product rule is a MINIMUM only
 *  (MIN_COIN_PURCHASE; the hard per-payment cap HARD_CAP_COIN_PURCHASE is a
 *  technical ceiling) and is enforced by the settlement chain for modern
 *  checkouts — see app/api/paystack/credit.ts — while already-settled legacy
 *  payments keep redeeming at their original (smaller) amounts. */
export function claimedCoins(metadata: PaystackTransaction["metadata"]): number | null {
  const coins = Number(metadata?.coins);
  return Number.isSafeInteger(coins) && coins > 0 ? coins : null;
}
