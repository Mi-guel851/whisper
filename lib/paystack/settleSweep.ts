/**
 * The provider-side reconciliation sweep — the credit path that needs neither a
 * browser nor a webhook delivery.
 *
 * WHY THIS EXISTS
 *
 * Two paths already settle a Paystack charge: the client's verify call and the
 * signed IPN webhook. Both are *push* paths, and both can be absent at the same
 * time. A buyer can pay and never come back to the app (or the app can be
 * killed from the recents screen); the webhook can be unregistered in the
 * Paystack dashboard, pointed at a retired host, or simply fail to be delivered
 * while the endpoint is redeploying. In that state the money has moved, the
 * purchase record sits `pending` forever, and nobody notices until the buyer
 * complains.
 *
 * This sweep is the *pull* path. It asks Paystack (with the account secret key,
 * which is the same authority the webhook's HMAC is derived from) for the
 * successful charges in a window, and settles every reference that is not
 * already credited through the SAME settlement chain as every other path:
 *
 *      list (gateway, authenticated)
 *        → verify each reference (gateway, authoritative)
 *        → settleGatewayPayment (ownership, amount, currency, idempotent credit)
 *
 * It therefore cannot mint coins: a reference that is not a successful charge at
 * the gateway never reaches the ledger, and a reference that is already credited
 * is a replay the database answers with the current balance.
 *
 * BOUNDED ON PURPOSE
 *
 * Each candidate costs one verify call and at most one database write, so a run
 * is capped (`limit`, default 25) and the window is short (`from`/`to`,
 * typically the last few days). Overlapping runs are safe — the ledger is
 * idempotent — so the scheduler is free to run it more often than the window it
 * scans.
 */

import { parseLegacyReference } from "@/lib/paymentOwnership";
import { settleGatewayPayment } from "@/app/api/paystack/credit";
import {
  PurchaseError,
  coinPaymentReconciliation,
  isValidPaymentReference,
} from "./purchase";
import {
  PaystackTransportError,
  listPaystackTransactions,
  paystackConfigured,
  verifyPaystackTransaction,
} from "./server";

export type SweepOutcome =
  | "credited"
  | "replay"
  | "pending"
  | "rejected"
  | "unavailable"
  | "skipped";

export type SweepEntry = {
  reference: string;
  outcome: SweepOutcome;
  coins?: number;
  detail?: string;
};

export type SweepReport = {
  window: { from: string; to: string };
  /** Successful transactions the gateway returned, across the scanned pages. */
  scanned: number;
  /** Of those, the ones that were not already credited (and were therefore checked). */
  candidates: number;
  credited: number;
  replays: number;
  rejected: number;
  unavailable: number;
  entries: SweepEntry[];
};

export type SweepOptions = {
  from: string;
  to: string;
  /** Pages of `perPage` successful transactions to read. Default 2, max 10. */
  pages?: number;
  /** Transactions per page. Default 50, max 100. */
  perPage?: number;
  /** References to verify-and-settle in this run. Default 25, max 100. */
  limit?: number;
};

const MAX_PAGES = 10;
const MAX_LIMIT = 100;

/**
 * Settle every gateway-confirmed charge in the window that is not yet credited.
 *
 * Throws `PurchaseError` (503) when the purchase ledger is unreachable — a sweep
 * that cannot tell what is credited must not start crediting — and
 * `PaystackTransportError` when the gateway cannot be listed.
 */
export async function sweepPaystackCredits(options: SweepOptions): Promise<SweepReport> {
  const pages = Math.min(MAX_PAGES, Math.max(1, Math.trunc(options.pages ?? 2)));
  const perPage = Math.min(100, Math.max(1, Math.trunc(options.perPage ?? 50)));
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(options.limit ?? 25)));

  const report: SweepReport = {
    window: { from: options.from, to: options.to },
    scanned: 0,
    candidates: 0,
    credited: 0,
    replays: 0,
    rejected: 0,
    unavailable: 0,
    entries: [],
  };

  /* Collect the successful charges first. A reference appears once per page in
     practice, but the set makes a duplicated page impossible to double-count. */
  const references: string[] = [];
  const seen = new Set<string>();
  for (let page = 1; page <= pages; page++) {
    const result = await listPaystackTransactions({
      from: options.from,
      to: options.to,
      status: "success",
      page,
      perPage,
    });
    report.scanned += result.transactions.length;
    for (const tx of result.transactions) {
      const reference = typeof tx?.reference === "string" ? tx.reference : "";
      if (!isValidPaymentReference(reference) || seen.has(reference)) continue;
      seen.add(reference);
      references.push(reference);
    }
    if (page >= result.pageCount) break;
  }

  /* What is already credited, in ONE read of the purchase ledger (the same
     joined report the admin tool shows). One query tells us both sides — the
     purchase row and its credit — so a reference already settled is skipped
     without a gateway call, and the whole pass costs one database read plus one
     verify per candidate instead of one read per listed charge.
     A ledger that cannot be read aborts the run: a sweep that cannot tell what
     is credited must not start crediting. */
  const creditedReferences = new Set<string>();
  try {
    const rows = await coinPaymentReconciliation(options.from, options.to);
    for (const row of rows) {
      if (!row.payment_reference) continue;
      if (row.purchase_credited_at || row.purchase_status === "credited" || row.credit_user_id) {
        creditedReferences.add(row.payment_reference);
      }
    }
  } catch (err) {
    if (err instanceof PurchaseError) throw err;
    throw new PurchaseError("Could not read the purchase ledger.", 503, "database");
  }

  for (const reference of references) {
    if (report.candidates >= limit) break;
    if (creditedReferences.has(reference)) continue;

    report.candidates += 1;

    const verified = await verifyPaystackTransaction(reference);
    if (verified.kind === "unavailable") {
      report.unavailable += 1;
      report.entries.push({ reference, outcome: "unavailable", detail: verified.reason });
      continue;
    }
    if (verified.kind === "pending") {
      report.entries.push({ reference, outcome: "pending" });
      continue;
    }
    if (verified.kind === "failed") {
      /* The provider's list said success and its verify says otherwise: trust
         verify (it is the per-transaction authority), credit nothing. */
      report.rejected += 1;
      report.entries.push({ reference, outcome: "rejected", detail: "gateway verify reports no successful charge" });
      continue;
    }

    /* Owner: the purchase record names it. For a legacy reference there is no
       record, so the gateway's metadata and then the reference itself are the
       same fallbacks the webhook uses. */
    const metaUserId = typeof verified.transaction.metadata?.user_id === "string"
      ? verified.transaction.metadata.user_id
      : null;
    const owner = metaUserId ?? parseLegacyReference(reference)?.userId ?? null;

    const settled = await settleGatewayPayment(verified.transaction, reference, owner);
    if (!settled.ok) {
      if (settled.status >= 500) {
        report.unavailable += 1;
        report.entries.push({ reference, outcome: "unavailable", detail: settled.error });
      } else {
        report.rejected += 1;
        report.entries.push({ reference, outcome: "rejected", detail: settled.error });
      }
      continue;
    }

    if (settled.alreadyCredited) {
      report.replays += 1;
      report.entries.push({ reference, outcome: "replay", coins: settled.coins });
    } else {
      report.credited += 1;
      report.entries.push({ reference, outcome: "credited", coins: settled.coins });
    }
  }

  return report;
}

/** Whole days of lookback for a scheduled run, clamped to what Paystack serves. */
export function sweepWindow(days = 3, now = new Date()): { from: string; to: string } {
  const span = Math.min(30, Math.max(1, Math.trunc(days)));
  return {
    from: new Date(now.getTime() - span * 24 * 60 * 60 * 1000).toISOString(),
    to: now.toISOString(),
  };
}

/* ------------------------------------------------------------------------- *
 * The opportunistic sweep
 *
 * The deployment runs on Vercel's free tier, where scheduled crons are not
 * available (tests/security-hardening.test.mjs keeps vercel.json cron-free), so
 * a backstop that only runs on a schedule would never run at all. Instead the
 * sweep rides on the payment system's own traffic: the first /api/paystack/verify
 * request after the interval runs one bounded pass in the background (`after()`,
 * so the response is not delayed). If nobody is using payments, there is nothing
 * to back-stop; the moment somebody is, stale charges get settled.
 *
 * `/api/paystack/sweep` (CRON_SECRET) and the admin reconciliation tool remain
 * for an operator who does have a scheduler.
 * ------------------------------------------------------------------------- */

const OPPORTUNISTIC_INTERVAL_MS = 10 * 60_000;

/**
 * Operational kill switch for the background pass: `PAYSTACK_SWEEP=off`.
 *
 * It exists so an operator (or a test suite that has no gateway to talk to) can
 * turn the background pass off without removing the routes that settle on
 * demand. Anything other than the explicit off values leaves it enabled, so an
 * unset variable behaves the way a production deployment expects.
 */
function opportunisticDisabled(): boolean {
  const flag = (process.env.PAYSTACK_SWEEP ?? "").trim().toLowerCase();
  return flag === "off" || flag === "0" || flag === "false" || flag === "disabled";
}
let lastAttemptAt = 0;
let inFlight: Promise<SweepReport | null> | null = null;

/** Test seam: forget the throttle so a test can observe two passes. */
export function resetOpportunisticSweep() {
  lastAttemptAt = 0;
  inFlight = null;
}

export function sweepOpportunistically(options: {
  minIntervalMs?: number;
  days?: number;
  limit?: number;
} = {}): Promise<SweepReport | null> {
  if (opportunisticDisabled() || !paystackConfigured()) return Promise.resolve(null);
  if (inFlight) return inFlight;

  const interval = Math.max(60_000, options.minIntervalMs ?? OPPORTUNISTIC_INTERVAL_MS);
  const now = Date.now();
  if (lastAttemptAt !== 0 && now - lastAttemptAt < interval) return Promise.resolve(null);
  lastAttemptAt = now;

  inFlight = (async () => {
    try {
      const report = await sweepPaystackCredits({
        ...sweepWindow(options.days ?? 2),
        pages: 1,
        perPage: 50,
        limit: options.limit ?? 5,
      });
      if (report.credited || report.rejected || report.unavailable) {
        console.log(
          `[paystack/sweep] opportunistic: credited ${report.credited}, replays ${report.replays}, ` +
            `rejected ${report.rejected}, unavailable ${report.unavailable}`
        );
      }
      return report;
    } catch (err) {
      /* A background backstop must never surface as a payment error: the
         verify response the buyer is waiting on does not depend on it. */
      console.warn("[paystack/sweep] opportunistic pass skipped:", err instanceof Error ? err.message : "unknown error");
      return null;
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}

export { PaystackTransportError };
