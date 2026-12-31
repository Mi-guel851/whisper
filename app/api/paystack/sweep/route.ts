import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { clientIp, consume, rateLimitedResponse } from "@/lib/apiGuard";
import { PurchaseError } from "@/lib/paystack/purchase";
import { paystackConfigured } from "@/lib/paystack/server";
import { PaystackTransportError, sweepPaystackCredits, sweepWindow } from "@/lib/paystack/settleSweep";

/**
 * The scheduled pull-path backstop: settle any gateway-confirmed charge whose
 * credit never happened.
 *
 * THE FAILURE THIS ANSWERS
 *
 * "I paid and my coins never arrived." The push paths are the client's verify
 * call and the signed webhook. Both can be missing at once — the buyer closed
 * the app before the confirm landed, the webhook is unregistered or pointed at
 * a retired host, or the delivery failed while the endpoint was redeploying.
 * Nothing in the product noticed, so the payment sat `pending` indefinitely.
 *
 * This route asks Paystack which charges succeeded in a window and settles the
 * uncredited ones through `lib/paystack/settleSweep.ts`, which uses the same
 * verify → ownership → amount → idempotent-credit chain as /verify and the
 * webhook. It cannot mint coins: a reference the gateway does not confirm never
 * reaches the wallet, and a reference already credited is a replay.
 *
 * AUTHORIZATION
 *
 * `Authorization: Bearer ${CRON_SECRET}` — the same contract every other sweep
 * in this app uses (`app/api/calls/sweep`, `app/api/chat/sweep`,
 * `app/api/cloudinary/sweep`). Nothing client-side may call it. Without the
 * secret the route answers 501 and does nothing.
 *
 * Both GET and POST are exported: Vercel Cron issues GET, and an operator or an
 * external scheduler usually POSTs. They run the same handler with the same
 * limits.
 *
 * PARAMETERS (all optional)
 *
 *   days   lookback window in whole days (default 3, max 30)
 *   pages  pages of 50 successful transactions to read (default 2, max 10)
 *   limit  references to verify-and-settle this run (default 25, max 100)
 *
 * Overlapping runs are safe — the ledger is idempotent — so a scheduler is free
 * to run this more often than the window it scans.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(req: NextRequest) {
  try {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) {
      return NextResponse.json(
        { error: "The reconciliation sweep is not configured on this server." },
        { status: 501 }
      );
    }
    const header = req.headers.get("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token || token.length !== cronSecret.length ||
        !timingSafeEqual(Buffer.from(token), Buffer.from(cronSecret))) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }

    if (!paystackConfigured()) {
      /* No account secret means no authority to ask Paystack what succeeded —
         and an unconfigured deployment is exactly when this route is most
         tempting to "help". It refuses instead. */
      return NextResponse.json(
        { error: "Paystack is not configured on this server." },
        { status: 501 }
      );
    }

    /* The secret gates the route; the bucket stops a misfiring cron (or a leaked
       secret) from becoming a verify flood. */
    const guard = await consume("paystack-sweep", clientIp(req.headers), 30, 60_000);
    if (guard) return rateLimitedResponse(guard);

    const params = new URL(req.url).searchParams;
    const days = Number(params.get("days") ?? 3);
    const pages = Number(params.get("pages") ?? 2);
    const limit = Number(params.get("limit") ?? 25);
    const window = sweepWindow(Number.isFinite(days) && days > 0 ? days : 3);

    const report = await sweepPaystackCredits({
      ...window,
      pages: Number.isFinite(pages) ? pages : undefined,
      limit: Number.isFinite(limit) ? limit : undefined,
    });

    if (report.credited || report.rejected || report.unavailable) {
      console.log(
        `[paystack/sweep] scanned ${report.scanned}, checked ${report.candidates}, ` +
          `credited ${report.credited}, replays ${report.replays}, ` +
          `rejected ${report.rejected}, unavailable ${report.unavailable}`
      );
      for (const entry of report.entries) {
        if (entry.outcome === "rejected" || entry.outcome === "unavailable") {
          console.warn(`[paystack/sweep] ${entry.outcome} ${entry.reference}: ${entry.detail ?? "no detail"}`);
        }
      }
    }

    return NextResponse.json({ ok: true, ...report });
  } catch (err) {
    if (err instanceof PurchaseError) {
      console.error("[paystack/sweep] purchase ledger unavailable:", err.code);
      return NextResponse.json({ error: "Payment confirmation is temporarily unavailable" }, { status: 503 });
    }
    if (err instanceof PaystackTransportError) {
      console.error("[paystack/sweep] gateway unavailable:", err.message);
      return NextResponse.json({ error: "Paystack could not be reached" }, { status: 502 });
    }
    console.error("[paystack/sweep]", err instanceof Error ? err.message : "unknown error");
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
