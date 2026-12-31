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
  /** Provider-reported processing fee, in the same minor units as amount. */
  fees?: unknown;
  requested_amount?: unknown;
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
  /* A poisoned or broken FX feed must not reprice coins: a rate outside any
     plausible NGN/USD range is refused rather than validated against. */
  if (!Number.isFinite(ngn) || ngn < 100 || ngn > 10000) return false;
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
  const raw = metadata?.coins;
  /* Strict shape: a number, or a plain digit string. Number() alone would
     accept "1e3", " 100 ", true and [] as quantities nobody typed. */
  const coins =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && /^\d+$/.test(raw)
        ? Number(raw)
        : NaN;
  return Number.isSafeInteger(coins) && coins > 0 ? coins : null;
}

/** Only call with a server-verified transaction or signature-verified webhook.
 * A customer-paid processing fee is not extra coin principal. Never estimate
 * fees from a receipt, client metadata, percentages or a generous tolerance. */
export function verifiedPurchaseAmount(tx: PaystackTransaction, expected: number): boolean {
  const amount = minorUnits(tx.amount);
  if (!Number.isSafeInteger(expected) || expected <= 0 || !Number.isSafeInteger(amount) || amount <= 0) return false;
  if (amount === expected) return true;
  const fees = providerFee(tx);
  return fees !== null && fees > 0 && amount - fees === expected;
}
export function providerFee(tx: PaystackTransaction): number | null {
  if (tx.fees === null || tx.fees === undefined || tx.fees === "") return null;
  const fees = minorUnits(tx.fees), amount = minorUnits(tx.amount);
  return Number.isSafeInteger(fees) && fees >= 0 && Number.isSafeInteger(amount) && fees < amount ? fees : null;
}
export async function validateTransactionAmount(region: ChargeRegion, coins: number, tx: PaystackTransaction, ngnPerUsd?: number): Promise<boolean> {
  if (await validateAmount(region, coins, Number(tx.amount), ngnPerUsd)) return true;
  const fees = providerFee(tx);
  return fees !== null && fees > 0 && await validateAmount(region, coins, Number(tx.amount) - fees, ngnPerUsd);
}

function minorUnits(value: unknown): number {
  if (typeof value === "number") return value;
  return typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
}
