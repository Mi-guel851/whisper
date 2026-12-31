import { NextRequest, NextResponse } from "next/server";

import { handleAdminError, logAdmin, requireAdmin } from "@/lib/admin/auth";
import { getLiveRatesPerUsd } from "@/lib/currency";
import { parseLegacyReference } from "@/lib/paymentOwnership";
import type { PaystackTransaction } from "@/lib/paystack/shared";
import {
  PurchaseError,
  coinPaymentReconciliation,
  getCoinPurchase,
  isValidPaymentReference,
} from "@/lib/paystack/purchase";
import { buildReconciliationReport } from "@/lib/paystack/reconciliation";
import {
  PaystackTransportError,
  listPaystackTransactions,
  paystackConfigured,
  verifyPaystackTransaction,
} from "@/lib/paystack/server";
import { settleGatewayPayment } from "@/app/api/paystack/credit";

/**
 * Historical payment reconciliation — report, then (separately) recover.
 *
 *   GET  /api/admin/payments/reconciliation?from=&to=&pages=
 *        Read-only. Lists Paystack's successful charges for the window, joins
 *        them against the purchase ledger and the coin ledger, and classifies
 *        every one: credited, legacy-credited, recoverable, ambiguous.
 *
 *   POST /api/admin/payments/reconciliation
 *        { references: [...], confirm: "credit-verified-payments", reason? }
 *        Credits the NAMED references only. Each one is re-verified against
 *        Paystack at that moment, ownership and quantity are re-established,
 *        and the credit runs through the same idempotent settlement function
 *        as the webhook. Every recovery is written to the admin audit log.
 *
 * WHY IT IS TWO CALLS, NOT ONE BUTTON
 *
 * A reconciliation view that credits as it renders is a machine deciding whose
 * money to mint, on data nobody read. The report is the evidence; the POST is
 * the decision, taken by a named administrator, for a reference they chose. No
 * endpoint here ever "credits everything outstanding".
 *
 * Both calls go through `requireAdmin` — the account allowlist, the PIN, the
 * rate limit and the audit identity are checked before any Paystack or Supabase
 * client exists.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_WINDOW_DAYS = 366;
const DEFAULT_WINDOW_DAYS = 90;
const MAX_PAGES = 10;
const MAX_RECOVERIES = 100;
const CONFIRMATION = "credit-verified-payments";

function parseWindow(fromParam: string | null, toParam: string | null) {
  const to = toParam ? new Date(toParam) : new Date();
  const from = fromParam
    ? new Date(fromParam)
    : new Date(to.getTime() - DEFAULT_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    return null;
  }
  if (to.getTime() - from.getTime() > MAX_WINDOW_DAYS * 24 * 60 * 60 * 1000) {
    return null;
  }
  return { from: from.toISOString(), to: to.toISOString() };
}

export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req, undefined, "payments.reconcile");

    const url = new URL(req.url);
    const window = parseWindow(url.searchParams.get("from"), url.searchParams.get("to"));
    if (!window) {
      return NextResponse.json(
        { error: `Use an ISO from/to range of at most ${MAX_WINDOW_DAYS} days, with from ≤ to.` },
        { status: 400 }
      );
    }

    if (!paystackConfigured()) {
      return NextResponse.json(
        {
          error:
            "PAYSTACK_SECRET_KEY is not set on the server, so Paystack's transactions cannot be read.",
          misconfigured: true,
        },
        { status: 500 }
      );
    }

    const requestedPages = Math.min(
      MAX_PAGES,
      Math.max(1, Number.parseInt(url.searchParams.get("pages") ?? "2", 10) || 2)
    );

    const transactions: PaystackTransaction[] = [];
    let page = 1;
    let pageCount = 1;
    let total = 0;
    do {
      const result = await listPaystackTransactions({
        from: window.from,
        to: window.to,
        status: "success",
        page,
        perPage: 100,
      });
      transactions.push(...result.transactions);
      pageCount = result.pageCount || 1;
      total = result.total;
      page += 1;
    } while (page <= Math.min(requestedPages, pageCount));

    const ledger = await coinPaymentReconciliation(window.from, window.to);
    const { rates } = await getLiveRatesPerUsd();
    const ngnPerUsd = rates.NGN ?? 1550;

    const report = await buildReconciliationReport({
      from: window.from,
      to: window.to,
      transactions,
      ledger,
      ngnPerUsd,
    });

    return NextResponse.json(
      {
        ...report,
        paystack: {
          pagesRead: Math.min(requestedPages, pageCount),
          pageCount,
          totalReported: total,
          truncated: total > transactions.length,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof PaystackTransportError) {
      console.error("[admin/payments] paystack read failed:", err.message);
      return NextResponse.json(
        { error: "Paystack could not be reached. Try again shortly." },
        { status: 503 }
      );
    }
    return handleAdminError(err, "admin/payments/reconciliation");
  }
}

type RecoveryResult = {
  reference: string;
  outcome: "credited" | "replayed" | "not_successful" | "ambiguous" | "retry" | "failed";
  userId?: string;
  coins?: number;
  balance?: number;
  reason?: string;
};

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as
      | { references?: unknown; confirm?: unknown; reason?: unknown }
      | null;
    const admin = await requireAdmin(req, body, "payments.reconcile");

    if (!paystackConfigured()) {
      return NextResponse.json(
        {
          error:
            "PAYSTACK_SECRET_KEY is not set on the server, so a recovery cannot be verified.",
          misconfigured: true,
        },
        { status: 500 }
      );
    }

    /* Explicit approval is a literal, not a boolean: a mis-click in a console,
       or a script that found the endpoint, cannot phrase it by accident. */
    if (body?.confirm !== CONFIRMATION) {
      return NextResponse.json(
        {
          error: `Refusing to credit without explicit approval. Send confirm: "${CONFIRMATION}".`,
        },
        { status: 400 }
      );
    }

    const references = Array.isArray(body?.references)
      ? Array.from(
          new Set(
            body.references.filter(
              (value): value is string => typeof value === "string" && isValidPaymentReference(value)
            )
          )
        )
      : [];

    if (references.length === 0) {
      return NextResponse.json(
        { error: "Name the references to recover. Nothing is credited implicitly." },
        { status: 400 }
      );
    }
    if (references.length > MAX_RECOVERIES) {
      return NextResponse.json(
        { error: `Recover at most ${MAX_RECOVERIES} references per request.` },
        { status: 400 }
      );
    }

    const reason =
      typeof body?.reason === "string" && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : "historical uncredited payment";

    const results: RecoveryResult[] = [];

    for (const reference of references) {
      const verdict = await verifyPaystackTransaction(reference);

      if (verdict.kind === "unavailable") {
        results.push({ reference, outcome: "retry", reason: "gateway unavailable" });
        continue;
      }
      if (verdict.kind !== "success") {
        results.push({
          reference,
          outcome: "not_successful",
          reason: verdict.kind === "pending" ? "still settling" : "gateway reports failure",
        });
        continue;
      }

      const tx = verdict.transaction;

      let owner: string | null;
      try {
        const purchase = await getCoinPurchase(reference);
        owner =
          purchase?.user_id ??
          (typeof tx.metadata?.user_id === "string" ? tx.metadata.user_id : null) ??
          parseLegacyReference(reference)?.userId ??
          null;
      } catch (err) {
        if (err instanceof PurchaseError) {
          results.push({ reference, outcome: "failed", reason: err.message });
          continue;
        }
        throw err;
      }

      if (!owner) {
        results.push({
          reference,
          outcome: "ambiguous",
          reason: "no owner can be established for this charge",
        });
        continue;
      }

      const settled = await settleGatewayPayment(tx, reference, null);
      if (!settled.ok) {
        results.push({
          reference,
          outcome: settled.status >= 500 ? "retry" : "failed",
          reason: settled.error,
        });
        continue;
      }

      results.push({
        reference,
        outcome: settled.alreadyCredited ? "replayed" : "credited",
        userId: settled.userId,
        coins: settled.coins,
        balance: settled.balance,
      });

      await logAdmin(admin.db, admin.adminId, "coin.payment_recovered", settled.userId, {
        reference,
        coins: settled.coins,
        balance_after: settled.balance,
        already_credited: settled.alreadyCredited,
        reason,
      });
    }

    const credited = results.filter((entry) => entry.outcome === "credited").length;
    const replayed = results.filter((entry) => entry.outcome === "replayed").length;
    const needsAttention = results.filter(
      (entry) => entry.outcome !== "credited" && entry.outcome !== "replayed"
    ).length;

    return NextResponse.json({
      summary: { requested: references.length, credited, replayed, needsAttention },
      results,
    });
  } catch (err) {
    return handleAdminError(err, "admin/payments/recovery");
  }
}
