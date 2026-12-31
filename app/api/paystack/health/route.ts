import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { siteOrigin } from "@/lib/siteUrl";
import {
  PurchaseError,
  coinPaymentReconciliation,
  purchaseDb,
} from "@/lib/paystack/purchase";
import {
  externalCoinChannels,
  listPaystackTransactions,
  paystackConfigured,
  paystackKeyMode,
  paystackModeProblem,
} from "@/lib/paystack/server";

/**
 * One request that answers "why did a paid charge not become coins?"
 *
 * WHY A ROUTE AND NOT A LOG LINE
 *
 * Every reason a gateway-confirmed charge can fail to credit is an *absence*:
 * no `PAYSTACK_SECRET_KEY` on the deployment (the webhook refuses, /verify
 * cannot ask, and the sweep refuses), the settlement migration never applied
 * (`payment_settlement_ready()` false), the webhook URL not registered in the
 * Paystack dashboard, no `CRON_SECRET` so the sweep never runs, or the account
 * key lacking permission to list transactions. None of those throw a visible
 * error to the buyer — they present as "I paid and nothing happened", which is
 * the hardest kind of bug to triage from a support message.
 *
 * This endpoint states each one as a boolean plus the exact webhook URL to
 * register, and counts the purchases that are paid-or-pending but not credited,
 * so the answer is one curl away instead of a dashboard expedition.
 *
 * Gated by `Authorization: Bearer ${CRON_SECRET}` like every other operational
 * sweep, and it reports PRESENCE, never values: no key, no secret, no email, no
 * wallet contents.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PENDING_WINDOW_DAYS = 14;

async function handle(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!cronSecret || !token || token.length !== cronSecret.length ||
      !timingSafeEqual(Buffer.from(token), Buffer.from(cronSecret))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  /* 1. Secret + settlement readiness: the two conditions without which NO path
        can credit anything. */
  const configured = paystackConfigured();

  let settlementReady = false;
  let settlementError: string | null = null;
  try {
    const { data, error } = await purchaseDb().rpc("payment_settlement_ready");
    settlementReady = !error && data === true;
    if (error) settlementError = error.message;
  } catch (err) {
    settlementError = err instanceof Error ? err.message : "unknown error";
  }

  /* 2. Can this deployment read the account's transactions? That is the same
        authority the sweep needs, and a key scoped to the wrong mode (test key
        on a live account) fails here while /verify still works. */
  let listAccess: "ok" | "denied" | "unavailable" | "not_configured" = "not_configured";
  if (configured) {
    try {
      const now = new Date();
      await listPaystackTransactions({
        from: new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString(),
        to: now.toISOString(),
        perPage: 1,
      });
      listAccess = "ok";
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      listAccess = /not configured/i.test(message) ? "not_configured" : /authoriz|forbidden|denied/i.test(message) ? "denied" : "unavailable";
    }
  }

  /* 3. The backlog: purchases opened in the window that are not credited. A
        backlog that only grows is a deployment whose settlement paths are not
        arriving; a steady zero is a healthy one. */
  let pending = 0;
  let oldestPendingAt: string | null = null;
  let backlogError: string | null = null;
  try {
    const now = new Date();
    const from = new Date(now.getTime() - PENDING_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const rows = await coinPaymentReconciliation(from, now.toISOString());
    for (const row of rows) {
      if (!row.payment_reference) continue;
      if (row.purchase_status === "credited" || row.purchase_status === "reversed" ||
          row.purchase_status === "partially_refunded" || row.purchase_credited_at) continue;
      pending += 1;
      if (row.purchase_created_at && (!oldestPendingAt || row.purchase_created_at < oldestPendingAt)) {
        oldestPendingAt = row.purchase_created_at;
      }
    }
  } catch (err) {
    if (err instanceof PurchaseError) backlogError = err.code;
    else backlogError = err instanceof Error ? err.message : "unknown error";
  }

  return NextResponse.json({
    ok: true,
    /* The URL to paste into Paystack → Settings → API Keys & Webhooks. */
    webhook_url: `${siteOrigin()}/api/paystack/webhook`,
    /* Paystack redirects hosted checkouts here, and this route settles them. */
    return_url: `${siteOrigin()}/api/paystack/return`,
    sweep_url: `${siteOrigin()}/api/paystack/sweep`,
    checks: {
      paystack_secret: configured,
      /* Mode only, never the key: a test-mode secret on production mints
         coins for test cards, and a public/secret mode mismatch breaks
         verification after the buyer pays. */
      paystack_key_mode: paystackKeyMode(),
      paystack_mode_problem: paystackModeProblem(),
      external_coin_channels: [...externalCoinChannels()],
      settlement_functions: settlementReady,
      cron_secret: Boolean(cronSecret?.trim()),
      paystack_list_access: listAccess,
    },
    backlog: {
      window_days: PENDING_WINDOW_DAYS,
      uncredited_purchases: pending,
      oldest_uncredited_created_at: oldestPendingAt,
    },
    ...(settlementError ? { settlement_error: settlementError } : {}),
    ...(backlogError ? { backlog_error: backlogError } : {}),
    notes: [
      "paystack_secret false → the webhook refuses every delivery and nothing can be verified; set PAYSTACK_SECRET_KEY.",
      "settlement_functions false → supabase/migrations/202611200001_coin_purchase_records.sql and 202611230001_payment_provider_fees.sql are not applied.",
      "cron_secret false → /api/paystack/sweep cannot run; the pull-path backstop is disabled.",
      "paystack_list_access denied → the secret key is not valid for this account/mode; the sweep cannot enumerate charges.",
      "The dashboard webhook registration cannot be read with a secret key: confirm webhook_url is registered and that deliveries are arriving (Paystack dashboard → Webhooks → recent deliveries). If they are not, /api/paystack/return still settles every hosted checkout and /api/paystack/sweep covers the rest.",
    ],
  });
}

export async function GET(req: NextRequest) {
  return handle(req);
}
