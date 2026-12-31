/**
 * Paystack ↔ Whisper reconciliation — the report an administrator reads before
 * any historical credit is issued.
 *
 * THE PROBLEM IT SOLVES
 *
 * Some buyers paid before the webhook existed. Since the app-independent path
 * was not configured, and the browser path only credits while the page is
 * alive, successful charges can exist at Paystack with no corresponding coin
 * credit. Nobody has a list of them, because Whisper never wrote a purchase
 * record at the time.
 *
 * WHAT THIS DOES, AND DELIBERATELY DOES NOT DO
 *
 * It enumerates Paystack's successful charges for a window, joins them against
 * the purchase ledger and the coin ledger, and CLASSIFIES each one:
 *
 *   credited          a purchase row and a matching coin credit exist
 *   legacy_credited   a coin credit exists with no purchase row (pre-20261120)
 *   recoverable       paid, no credit, and the owner + quantity + amount are
 *                     all resolvable — the administrator may approve a credit
 *   ambiguous         paid, no credit, and something cannot be established
 *                     (no owner, no quantity, amount in the wrong band, a
 *                     quantity mismatch). Manual review only; never guessed.
 *
 * IT NEVER CREDITS. Classification is a read. Recovery is a separate, explicit
 * call for a named list of references (POST /api/admin/payments/reconciliation),
 * audited by the admin log.
 *
 * The classification is pure — transactions and ledger rows in, entries out —
 * so it can be executed in tests without a network or a database.
 */

import { basePriceForCoins, type ChargeRegion } from "@/lib/coins";
import { parseLegacyReference } from "@/lib/paymentOwnership";
import { claimedCoins, chargeRegion, validateTransactionAmount, verifiedPurchaseAmount, type PaystackTransaction } from "@/lib/paystack/shared";

export type LedgerRow = {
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

export type ReconciliationVerdict =
  | "credited"
  | "legacy_credited"
  | "recoverable"
  | "ambiguous"
  | "not_successful"
  | "unmatched";

export type ReconciliationEntry = {
  reference: string;
  verdict: ReconciliationVerdict;
  /** What the administrator may do: nothing, approve a credit, or review. */
  action: "none" | "credit" | "review";
  /** How the credit would be issued, when `action` is `credit`. */
  path: "purchase" | "legacy" | null;
  userId: string | null;
  coins: number | null;
  amountMinorUnits: number | null;
  currency: string | null;
  paidAt: string | null;
  channel: string | null;
  customerEmail: string | null;
  purchaseStatus: string | null;
  creditCoins: number | null;
  reasons: string[];
};

export type ReconciliationReport = {
  window: { from: string; to: string };
  scanned: { transactions: number; ledgerRows: number };
  summary: {
    credited: number;
    legacyCredited: number;
    recoverable: number;
    ambiguous: number;
    notSuccessful: number;
    coinsPendingRecovery: number;
  };
  entries: ReconciliationEntry[];
};

function asNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function iso(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

/**
 * Classify one gateway transaction.
 *
 * `ngnPerUsd` is injected so the legacy amount band is checked against a rate
 * the caller has already read once — a report must not fetch an FX feed per row.
 */
async function classify(
  tx: PaystackTransaction,
  ledger: LedgerRow | undefined,
  ngnPerUsd: number
): Promise<ReconciliationEntry> {
  const reference = typeof tx.reference === "string" ? tx.reference : "";
  const amountMinorUnits = asNumber(tx.amount);
  const currency = typeof tx.currency === "string" ? tx.currency.toUpperCase() : null;
  const status = typeof tx.status === "string" ? tx.status : "";
  const customerEmail =
    typeof tx.customer?.email === "string" ? tx.customer.email : null;

  const base: ReconciliationEntry = {
    reference,
    verdict: "unmatched",
    action: "review",
    path: null,
    userId: ledger?.purchase_user_id ?? null,
    coins: ledger?.purchase_coins ?? null,
    amountMinorUnits,
    currency,
    paidAt: iso(tx.paid_at),
    channel: typeof tx.channel === "string" ? tx.channel : null,
    customerEmail,
    purchaseStatus: ledger?.purchase_status ?? null,
    creditCoins: ledger?.credit_coins ?? null,
    reasons: [],
  };

  if (!reference) {
    return { ...base, verdict: "ambiguous", reasons: ["the transaction has no reference"] };
  }

  if (status !== "success") {
    return {
      ...base,
      verdict: "not_successful",
      action: "none",
      reasons: [`gateway status is "${status || "unknown"}"`],
    };
  }

  /* A refunded purchase is settled history, never a recovery candidate:
     recovering it would re-credit coins the refund already clawed back. */
  if (ledger?.purchase_status === "reversed" || ledger?.purchase_status === "partially_refunded") {
    return {
      ...base,
      verdict: "ambiguous",
      action: "review",
      reasons: [`purchase was ${ledger.purchase_status.replace("_", " ")}; do not recover`],
    };
  }

  const credited = ledger?.credit_user_id ?? null;

  /* ---------------------------------------------------------------- *
   * Already credited
   * ---------------------------------------------------------------- */
  if (credited) {
    if (ledger?.purchase_user_id && ledger.purchase_coins != null && ledger.credit_coins != null) {
      if (Number(ledger.purchase_coins) !== Number(ledger.credit_coins)) {
        return {
          ...base,
          verdict: "ambiguous",
          action: "review",
          userId: ledger.purchase_user_id,
          coins: Number(ledger.purchase_coins),
          creditCoins: Number(ledger.credit_coins),
          reasons: [
            `the purchase record says ${ledger.purchase_coins} coins but the ledger credited ${ledger.credit_coins}`,
          ],
        };
      }
      return {
        ...base,
        verdict: "credited",
        action: "none",
        userId: ledger.purchase_user_id,
        coins: Number(ledger.purchase_coins),
        creditCoins: Number(ledger.credit_coins),
        reasons: ["purchase record and coin ledger agree"],
      };
    }
    return {
      ...base,
      verdict: "legacy_credited",
      action: "none",
      userId: credited,
      coins: ledger?.credit_coins != null ? Number(ledger.credit_coins) : null,
      creditCoins: ledger?.credit_coins != null ? Number(ledger.credit_coins) : null,
      reasons: ["a coin credit exists without a purchase record (pre-20261120 legacy payment)"],
    };
  }

  /* ---------------------------------------------------------------- *
   * Paid, not credited — can this be recovered safely?
   * ---------------------------------------------------------------- */

  if (currency !== "NGN") {
    return {
      ...base,
      verdict: "ambiguous",
      reasons: [`charge currency is ${currency ?? "unknown"}, not NGN`],
    };
  }

  /* A recorded purchase fixes owner, quantity and principal. Only an exact
     provider-reported fee can account for a higher gross charge. */
  if (ledger?.purchase_user_id && ledger.purchase_coins != null) {
    const coins = Number(ledger.purchase_coins);
    const expected = Number(ledger.purchase_amount_minor_units ?? NaN);
    if (!verifiedPurchaseAmount(tx, expected)) {
      return {
        ...base,
        verdict: "ambiguous",
        userId: ledger.purchase_user_id,
        coins,
        reasons: [
          `the purchase record expected ${expected} minor units but Paystack recorded ${amountMinorUnits}`,
        ],
      };
    }
    return {
      ...base,
      verdict: "recoverable",
      action: "credit",
      path: "purchase",
      userId: ledger.purchase_user_id,
      coins,
      reasons: ["paid and never credited: the server-created purchase record matches the gateway"],
    };
  }

  /* No purchase record: this charge predates 202611200001 (or came from an old
     app build). The owner and quantity can still be established from the
     gateway's metadata or from the reference itself — but only when the amount
     matches the price for that quantity. */
  const legacy = parseLegacyReference(reference);
  const coins = claimedCoins(tx.metadata) ?? legacy?.coins ?? null;
  const owner =
    (typeof tx.metadata?.user_id === "string" ? tx.metadata.user_id : null) ?? legacy?.userId ?? null;

  if (!owner) {
    return {
      ...base,
      verdict: "ambiguous",
      reasons: ["no owner: neither metadata.user_id nor a Whisper reference format is present"],
    };
  }
  if (coins === null) {
    return {
      ...base,
      verdict: "ambiguous",
      userId: owner,
      reasons: ["no coin quantity: neither metadata.coins nor the reference states one"],
    };
  }
  if (legacy && legacy.userId !== owner) {
    return {
      ...base,
      verdict: "ambiguous",
      userId: owner,
      coins,
      reasons: ["the metadata owner and the reference owner disagree"],
    };
  }

  const region: ChargeRegion = chargeRegion(tx.metadata);
  const amountValid =
    amountMinorUnits != null &&
    (await validateTransactionAmount(region, coins, tx, ngnPerUsd));

  if (!amountValid) {
    const expected = basePriceForCoins(coins, region === "ngn");
    return {
      ...base,
      verdict: "ambiguous",
      userId: owner,
      coins,
      reasons: [
        `Paystack recorded ${amountMinorUnits} minor units; the price for ${coins} coins (${region}) is ${expected.amount} ${expected.currency}`,
      ],
    };
  }

  return {
    ...base,
    verdict: "recoverable",
    action: "credit",
    path: "legacy",
    userId: owner,
    coins,
    reasons: [
      "paid and never credited: owner, quantity and amount are all resolvable from the legacy reference/metadata",
    ],
  };
}

export async function buildReconciliationReport(input: {
  from: string;
  to: string;
  transactions: PaystackTransaction[];
  ledger: LedgerRow[];
  ngnPerUsd: number;
}): Promise<ReconciliationReport> {
  const byReference = new Map<string, LedgerRow>();
  for (const row of input.ledger) {
    if (row.payment_reference) byReference.set(row.payment_reference, row);
  }

  const entries: ReconciliationEntry[] = [];
  const seen = new Set<string>();

  for (const tx of input.transactions) {
    const reference = typeof tx.reference === "string" ? tx.reference : "";
    if (reference) seen.add(reference);
    entries.push(await classify(tx, byReference.get(reference), input.ngnPerUsd));
  }

  /* Purchases that Paystack did not return in the window: opened checkouts that
     were never paid, or a payment outside the query range. Listed so an
     administrator can see the whole picture; none of them is "recoverable"
     without a gateway transaction to prove the money moved. */
  for (const row of input.ledger) {
    if (!row.payment_reference || seen.has(row.payment_reference)) continue;
    if (row.purchase_status !== "pending" && row.purchase_status !== "failed") continue;
    entries.push({
      reference: row.payment_reference,
      verdict: "unmatched",
      action: "none",
      path: null,
      userId: row.purchase_user_id,
      coins: row.purchase_coins != null ? Number(row.purchase_coins) : null,
      amountMinorUnits:
        row.purchase_amount_minor_units != null ? Number(row.purchase_amount_minor_units) : null,
      currency: row.purchase_currency,
      paidAt: null,
      channel: null,
      customerEmail: null,
      purchaseStatus: row.purchase_status,
      creditCoins: row.credit_coins != null ? Number(row.credit_coins) : null,
      reasons: [
        row.purchase_status === "pending"
          ? "checkout opened and no successful Paystack charge was found in this window"
          : "the gateway reported this charge failed",
      ],
    });
  }

  const count = (verdict: ReconciliationVerdict) =>
    entries.filter((entry) => entry.verdict === verdict).length;

  return {
    window: { from: input.from, to: input.to },
    scanned: { transactions: input.transactions.length, ledgerRows: input.ledger.length },
    summary: {
      credited: count("credited"),
      legacyCredited: count("legacy_credited"),
      recoverable: count("recoverable"),
      ambiguous: count("ambiguous"),
      notSuccessful: count("not_successful"),
      coinsPendingRecovery: entries
        .filter((entry) => entry.verdict === "recoverable")
        .reduce((sum, entry) => sum + (entry.coins ?? 0), 0),
    },
    entries,
  };
}
