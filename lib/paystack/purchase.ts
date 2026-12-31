/**
 * Server-created coin purchases — the durable half of the payment system.
 *
 * WHY THIS EXISTS
 *
 * Before this module, the only record that a purchase had been attempted lived
 * in the buyer's browser (localStorage) and in the Paystack transaction's
 * metadata. If the browser never came back and the webhook was not configured,
 * nothing on Whisper's side knew a payment had been made — which is exactly the
 * production failure this work exists to close: successful charges with no way
 * to find, match or credit them.
 *
 * Now a purchase is a ROW, written by the server before the checkout opens:
 * owner, coin quantity, amount in minor units, currency and pricing region are
 * all fixed at that moment. Settlement compares the gateway's numbers against
 * this row rather than re-deriving a price from live FX, and reconciliation can
 * enumerate every purchase the same way Paystack enumerates charges.
 *
 * THE SHAPE OF A PURCHASE
 *
 *   pending   → created, no confirmed charge yet
 *   credited  → gateway-confirmed and coins delivered (atomically)
 *   failed    → the gateway reported the charge failed/abandoned
 *   abandoned → closed by reconciliation as stale (no charge ever appeared)
 *
 * A `failed` record can still be fulfilled: Paystack can report a successful
 * charge after a failed one, and the buyer's money is real either way.
 *
 * Everything in this file is server-only and runs as the service role. The
 * database functions it calls are EXECUTE-revoked from `anon` and
 * `authenticated` (202611200001), so no client can open, complete or price a
 * purchase.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import {
  HARD_CAP_COIN_PURCHASE,
  MIN_COIN_PURCHASE,
  chargeKoboForCoins,
  isPurchasableCoinAmount,
  type ChargeRegion,
} from "@/lib/coins";
import { getCountryInfo, getLiveRatesPerUsd } from "@/lib/currency";

export type CoinPurchase = {
  id: string;
  reference: string;
  user_id: string;
  coins: number;
  amount_minor_units: number;
  currency: string;
  region: ChargeRegion;
  status: "pending" | "credited" | "failed" | "abandoned" | "partially_refunded" | "reversed";
  refunded_amount_minor_units?: number | null;
  reversed_coins?: number | null;
  reversed_at?: string | null;
  provider_transaction_id: number | null;
  provider_channel: string | null;
  provider_paid_at: string | null;
  credited_at: string | null;
  customer_email: string | null;
  created_at: string;
};

export type FulfillmentResult = {
  userId: string;
  coins: number;
  balance: number;
  alreadyCredited: boolean;
};

export type PurchaseErrorCode =
  | "not_configured"
  | "invalid_input"
  | "unknown_reference"
  | "amount_mismatch"
  | "currency_mismatch"
  | "ownership"
  | "too_many_open"
  | "database";

export class PurchaseError extends Error {
  readonly status: number;
  readonly code: PurchaseErrorCode;

  constructor(message: string, status: number, code: PurchaseErrorCode = "database") {
    super(message);
    this.name = "PurchaseError";
    this.status = status;
    this.code = code;
  }
}

let cachedClient: SupabaseClient | null = null;

export function purchaseDb(): SupabaseClient {
  if (cachedClient) return cachedClient;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new PurchaseError(
      "Payment storage is not configured on the server.",
      500,
      "not_configured"
    );
  }
  cachedClient = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cachedClient;
}

/** Only used by tests that swap the service client between cases. */
export function resetPurchaseClientForTests() {
  cachedClient = null;
}

const REFERENCE_PATTERN = /^[a-zA-Z0-9_-]{1,200}$/;

export function isValidPaymentReference(reference: unknown): reference is string {
  return typeof reference === "string" && REFERENCE_PATTERN.test(reference);
}

/**
 * A reference that is unique, server-generated, gateway-legal and parseable by
 * the legacy ownership rule.
 *
 * WHY HYPHENS AND NOT UNDERSCORES
 *
 * This string is sent to Paystack as `reference` on /transaction/initialize,
 * and Paystack documents the allowed charset as "`-`, `.`, `=` and alphanumeric
 * characters". An underscore is outside that set: a gateway that enforces it
 * refuses the initialize call, which surfaces to the buyer as a generic
 * "payments are unavailable" before any money moves — a gateway error with no
 * payment behind it. Hyphens are inside the documented set, cost nothing, and
 * keep the reference readable.
 *
 * WHY THE SHAPE STILL MATTERS
 *
 * `whisper-<uuid>-<coins>-<16 hex>` (and the older `whisper_…` shapes) is
 * parsed by `parseLegacyReference` (lib/paymentOwnership.ts), so a reference
 * minted here can still be redeemed by the legacy chain — an installed app
 * build that predates purchase records, or a deployment rolled back mid-flight.
 */
export function newPaymentReference(userId: string, coins: number): string {
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(8)))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `whisper-${userId}-${coins}-${suffix}`;
}

/**
 * Open a purchase: price it from the trusted, server-side rate and write the
 * pending row. The client supplies a QUANTITY and nothing else — no amount, no
 * reference, no user id.
 */
export async function createCoinPurchase(input: {
  userId: string;
  coins: number;
  region: ChargeRegion;
  billingEmail?: string | null;
}): Promise<CoinPurchase> {
  const { userId, coins } = input;
  const region: ChargeRegion = input.region === "usd_via_ngn" ? "usd_via_ngn" : "ngn";

  if (!isPurchasableCoinAmount(coins)) {
    throw new PurchaseError(
      `The minimum coin purchase is ${MIN_COIN_PURCHASE.toLocaleString()} whole coins.`,
      400,
      "invalid_input"
    );
  }
  if (coins > HARD_CAP_COIN_PURCHASE) {
    throw new PurchaseError(
      `A single payment can settle at most ${HARD_CAP_COIN_PURCHASE.toLocaleString()} coins — split a larger purchase into multiple payments.`,
      400,
      "invalid_input"
    );
  }

  /* The rate is read here, once, and the resulting amount is frozen on the row.
     Settlement never re-derives it, so FX drift between checkout and webhook
     can no longer reject a paid charge. */
  const ngnPerUsd =
    region === "usd_via_ngn" ? (await getLiveRatesPerUsd()).rates.NGN ?? 1550 : 1550;
  const amountMinorUnits = chargeKoboForCoins(coins, region, ngnPerUsd);
  if (!Number.isSafeInteger(amountMinorUnits) || amountMinorUnits <= 0) {
    throw new PurchaseError("Could not price that purchase.", 500, "invalid_input");
  }

  const reference = newPaymentReference(userId, coins);

  const { data, error } = await purchaseDb().rpc("begin_coin_purchase", {
    target_user: userId,
    payment_reference: reference,
    coin_amount: coins,
    amount_minor_units: amountMinorUnits,
    currency_code: "NGN",
    pricing_region: region,
    billing_email: input.billingEmail ?? null,
  });

  if (error) {
    if (/too many open purchases/i.test(error.message)) {
      throw new PurchaseError(
        "You already have several payments open. Finish or close one before starting another.",
        429,
        "too_many_open"
      );
    }
    if (/belongs to another account/i.test(error.message)) {
      throw new PurchaseError("That payment reference is not available.", 409, "ownership");
    }
    throw new PurchaseError("Could not start that purchase.", 500, "database");
  }

  const row = (Array.isArray(data) ? data[0] : data) as CoinPurchase | null;
  if (!row?.reference) {
    throw new PurchaseError("Could not start that purchase.", 500, "database");
  }

  return {
    ...row,
    coins: Number(row.coins),
    amount_minor_units: Number(row.amount_minor_units),
  };
}

/** The server-created record for a reference, or null for a legacy reference. */
export async function getCoinPurchase(reference: string): Promise<CoinPurchase | null> {
  if (!isValidPaymentReference(reference)) return null;
  const { data, error } = await purchaseDb().rpc("get_coin_purchase", {
    payment_reference: reference,
  });
  if (error) {
    /* A missing migration must not silently look like "no purchase" — that
       would route a modern charge down the legacy path and lose the price
       lock. Surface it as a server error instead. */
    if (error.code === "PGRST202" || error.code === "42883") {
      throw new PurchaseError(
        "Purchase records are not available. Apply supabase/migrations/202611200001_coin_purchase_records.sql.",
        500,
        "not_configured"
      );
    }
    throw new PurchaseError("Could not read that purchase.", 500, "database");
  }
  const row = (Array.isArray(data) ? data[0] : data) as CoinPurchase | null;
  if (!row?.reference) return null;
  return {
    ...row,
    coins: Number(row.coins),
    amount_minor_units: Number(row.amount_minor_units),
  };
}

/**
 * Credit a gateway-confirmed purchase exactly once.
 *
 * The database function owns the guarantees: advisory lock on the reference,
 * amount/currency compared against the stored row, the wallet update and the
 * ledger insert and the `credited` transition in one transaction.
 */
export async function fulfillCoinPurchase(input: {
  reference: string;
  amountMinorUnits: number;
  currency: string;
  providerTransactionId?: number | null;
  providerChannel?: string | null;
  providerPaidAt?: string | null;
  providerFees?: number | null;
  feeAdjusted?: boolean;
}): Promise<FulfillmentResult> {
  if (!isValidPaymentReference(input.reference)) {
    throw new PurchaseError("Invalid payment reference.", 400, "invalid_input");
  }

  const { data, error } = await purchaseDb().rpc(input.feeAdjusted ? "fulfill_coin_purchase_with_fees" : "fulfill_coin_purchase", {
    p_reference: input.reference,
    p_provider_amount_minor_units: input.amountMinorUnits,
    p_provider_currency: String(input.currency || "").toUpperCase(),
    /* Gateway fields are sanitized before they reach typed columns: an
       unparseable paid_at or a negative transaction id must not turn a
       paid charge into a permanent 500 that retries forever. */
    p_provider_transaction_id:
      input.providerTransactionId != null &&
      Number.isSafeInteger(input.providerTransactionId) &&
      input.providerTransactionId > 0
        ? input.providerTransactionId
        : null,
    p_provider_channel: input.providerChannel ? input.providerChannel.slice(0, 40) : null,
    p_provider_paid_at:
      input.providerPaidAt && !Number.isNaN(Date.parse(input.providerPaidAt))
        ? input.providerPaidAt
        : null,
    ...(input.feeAdjusted ? { p_provider_fees_minor_units: input.providerFees ?? null } : {}),
  });

  if (error) {
    if (/unknown purchase reference/i.test(error.message)) {
      throw new PurchaseError("No purchase matches that reference.", 404, "unknown_reference");
    }
    if (/amount mismatch/i.test(error.message)) {
      throw new PurchaseError("Amount mismatch", 400, "amount_mismatch");
    }
    if (/currency mismatch/i.test(error.message)) {
      throw new PurchaseError("Currency mismatch", 400, "currency_mismatch");
    }
    if (/another account/i.test(error.message)) {
      throw new PurchaseError("Payment belongs to another account.", 403, "ownership");
    }
    if (/reversed/i.test(error.message)) {
      throw new PurchaseError("Payment was refunded and reversed.", 400, "amount_mismatch");
    }
    if (error.code === "PGRST202" || error.code === "42883") {
      throw new PurchaseError(
        "Purchase records are not available. Apply supabase/migrations/202611200001_coin_purchase_records.sql.",
        500,
        "not_configured"
      );
    }
    throw new PurchaseError("Failed to credit account", 500, "database");
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        purchase_user_id: string;
        purchased_coins: number;
        wallet_balance: number;
        already_credited: boolean;
      }
    | null;

  if (!row || typeof row.wallet_balance !== "number" || !Number.isSafeInteger(Number(row.wallet_balance))) {
    throw new PurchaseError("Payment credit was not confirmed", 503, "database");
  }

  return {
    userId: row.purchase_user_id,
    coins: Number(row.purchased_coins),
    balance: Number(row.wallet_balance),
    alreadyCredited: row.already_credited === true,
  };
}

/** Close a pending purchase the gateway says did not succeed. Never credits. */
export async function markCoinPurchaseFailed(reference: string, reason: string): Promise<void> {
  if (!isValidPaymentReference(reference)) return;
  try {
    await purchaseDb().rpc("mark_coin_purchase_failed", {
      payment_reference: reference,
      reason: reason.slice(0, 200),
    });
  } catch {
    /* Closing a failed purchase is housekeeping; it must never turn a payment
       response into an error. */
  }
}

export type ReconciliationRow = {
  payment_reference: string;
  purchase_user_id: string | null;
  purchase_coins: number | null;
  purchase_amount_minor_units: number | null;
  purchase_currency: string | null;
  purchase_status: string | null;
  purchase_created_at: string | null;
  purchase_credited_at: string | null;
  credit_user_id: string | null;
  credit_coins: number | null;
  credit_created_at: string | null;
};

/** Purchases and purchase credits in a window, joined by reference. */
export async function coinPaymentReconciliation(
  from: string,
  to: string
): Promise<ReconciliationRow[]> {
  const { data, error } = await purchaseDb().rpc("coin_payment_reconciliation", {
    from_ts: from,
    to_ts: to,
  });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") {
      throw new PurchaseError(
        "Reconciliation is not available. Apply supabase/migrations/202611200001_coin_purchase_records.sql.",
        500,
        "not_configured"
      );
    }
    throw new PurchaseError("Could not read the purchase ledger.", 500, "database");
  }
  return (Array.isArray(data) ? data : []) as ReconciliationRow[];
}

/**
 * Which price list an account buys from, decided by the SERVER.
 *
 * The region used to arrive in the initialize request body, on the theory
 * that claiming the USD list dishonestly only overpays. That is backwards:
 * the NGN list (₦10/coin) is the CHEAPER one next to $0.01/coin converted
 * at ~₦1,550/$, so any USD-region buyer could name "ngn" in one JSON field
 * and take ~35% off every purchase, and a legacy charge could do the same
 * through its metadata. The price list now comes from the account's own
 * profile country — the same country both clients display prices from —
 * read here with the service role. The client names a quantity and nothing
 * else. (The profile country itself is self-declared at signup; that is
 * the product's regional-pricing rule, and it is at least one consistent,
 * auditable statement instead of a per-request claim.)
 *
 * A missing profile/country prices as USD, matching getCountryInfo(null)
 * on both clients. A database failure throws: mispricing a purchase is
 * worse than refusing to open it.
 */
export async function pricingRegionForUser(userId: string): Promise<ChargeRegion> {
  const { data, error } = await purchaseDb()
    .from("profiles")
    .select("country_code")
    .eq("id", userId)
    .maybeSingle();
  if (error) {
    throw new PurchaseError("Could not price that purchase.", 503, "database");
  }
  const code = (data as { country_code?: string | null } | null)?.country_code ?? null;
  return getCountryInfo(code).ngnRegion ? "ngn" : "usd_via_ngn";
}

export type ReversalResult = {
  userId: string | null;
  coinsClawed: number;
  balance: number | null;
  alreadyProcessed: boolean;
  credited: boolean;
};

/**
 * Claw back the coins a processed refund paid for (202612310009).
 *
 * Idempotent per refund key: Paystack retries webhooks, and a replayed
 * refund.processed must not debit twice. Partial refunds claw back the
 * proportional share of the purchase, cumulatively. A refund that arrives
 * before the credit is recorded as a tombstone and the later credit lands
 * net of it — a replayed charge.success can never resurrect refunded coins.
 * The debit may take the balance negative when the coins were already
 * spent: that is a debt the next credit repays, not a write-off.
 */
export async function reverseCoinPurchase(input: {
  reference: string;
  refundKey: string;
  refundAmountMinorUnits: number;
  currency: string;
  reason?: string;
}): Promise<ReversalResult> {
  if (!isValidPaymentReference(input.reference)) {
    throw new PurchaseError("Invalid payment reference.", 400, "invalid_input");
  }
  if (!Number.isSafeInteger(input.refundAmountMinorUnits) || input.refundAmountMinorUnits <= 0) {
    throw new PurchaseError("Invalid refund amount.", 400, "invalid_input");
  }
  const { data, error } = await purchaseDb().rpc("reverse_coin_purchase", {
    p_reference: input.reference,
    p_refund_key: input.refundKey.slice(0, 200),
    p_refund_amount_minor_units: input.refundAmountMinorUnits,
    p_currency: String(input.currency || "").toUpperCase(),
    p_reason: (input.reason ?? "refund processed").slice(0, 200),
  });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") {
      throw new PurchaseError(
        "Refund reversal is not available. Apply supabase/migrations/202612310009_coin_purchase_reversals.sql.",
        503,
        "not_configured"
      );
    }
    if (/currency mismatch/i.test(error.message)) {
      throw new PurchaseError("Currency mismatch", 400, "currency_mismatch");
    }
    throw new PurchaseError("Failed to reverse purchase", 503, "database");
  }
  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        purchase_user_id: string | null;
        coins_clawed: number;
        wallet_balance: number | null;
        already_processed: boolean;
        was_credited: boolean;
      }
    | null;
  if (!row) throw new PurchaseError("Refund reversal was not confirmed", 503, "database");
  return {
    userId: row.purchase_user_id,
    coinsClawed: Number(row.coins_clawed),
    balance: row.wallet_balance === null ? null : Number(row.wallet_balance),
    alreadyProcessed: row.already_processed === true,
    credited: row.was_credited === true,
  };
}

/** Fail before opening checkout when the settlement migration is unavailable. */
export async function assertPaymentSettlementReady(): Promise<void> {
  const { data, error } = await purchaseDb().rpc("payment_settlement_ready");
  if (error || data !== true) throw new PurchaseError("Payment settlement is not ready on this deployment.", 503, "not_configured");
}
