import { NextRequest, NextResponse } from "next/server";

import { verifyPaystackSignature } from "@/lib/paystack/signature";
import { parseLegacyReference } from "@/lib/paymentOwnership";
import { markCoinPurchaseFailed } from "@/lib/paystack/purchase";
import type { PaystackTransaction } from "@/lib/paystack/shared";
import { settleGatewayPayment, type CreditResult } from "../credit";

/**
 * The Paystack IPN endpoint: coins are released when PAYSTACK confirms the
 * charge, not when the browser happens to be around.
 *
 * THIS IS THE ENDPOINT THE PAYSTACK DASHBOARD MUST POINT AT
 *
 *   https://<the-canonical-public-host>/api/paystack/webhook
 *
 * Whisper's canonical public origin is https://whi-sper.me (see
 * `lib/siteUrl.ts` / `shared/publicOrigins.ts`), so the URL to paste into
 * Settings → API Keys & Webhooks → Live Webhook URL is:
 *
 *   https://whi-sper.me/api/paystack/webhook
 *
 * The path is unchanged and the route is still served by the legacy Vercel
 * hostname during the transition, so an existing registration there keeps
 * delivering. Point the dashboard at the canonical host and keep the old
 * endpoint live until the new one has a day of successful deliveries; the
 * redirect in `middleware.ts` deliberately never touches `/api/*` for exactly
 * this reason.
 *
 * WHY THIS ROUTE EXISTS
 *
 * The browser callback only credits while the page is alive to finish the
 * verify round trip. A buyer who closes the app on the success screen, whose
 * network blips at the hand-over, whose Android WebView is backgrounded
 * mid-verify, or whose bank transfer is still "pending" when the only verify
 * attempt runs, has paid at the gateway and received nothing. Paystack's IPN is
 * the app-independent path: it POSTs the confirmed transaction here, signed,
 * and we credit it.
 *
 * SECURITY
 *
 *   * `x-paystack-signature` is verified against PAYSTACK_SECRET_KEY — the
 *     account secret, which is also the IPN signing key — BEFORE the body is
 *     parsed. An unverified body is a public-URL byte string and must never
 *     reach the ledger.
 *   * Without a configured secret the endpoint answers 503 and says so in the
 *     logs. It does not open up "in the meantime".
 *   * The owner comes from the server-created purchase record, or — for a
 *     legacy reference — from the gateway's metadata / the reference itself,
 *     through the same ownership chain /verify uses. There is no session here;
 *     the HMAC is the session.
 *   * The coin quantity and price come from the server's own record, or are
 *     recomputed from the central rate. Nothing in the request body can invent
 *     a cheaper price or a larger quantity.
 *
 * IDEMPOTENCE AND FAILURE
 *
 * The database credits a reference once. A replay, a second delivery, or an IPN
 * racing the browser's own verify credits exactly once and returns the current
 * balance. The response is a 200 only after the write has committed (or after a
 * deliberate policy rejection). A transient failure — database down, purchase
 * lookup unavailable — returns 503 so Paystack retries instead of losing a paid
 * credit.
 *
 * A `charge.failed` / `charge.reversed` event closes a pending purchase record
 * and credits nothing. It is acked: there is nothing for Paystack to retry.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const secret = process.env.PAYSTACK_SECRET_KEY?.trim();
  if (!secret) {
    console.error(
      "[paystack-webhook] PAYSTACK_SECRET_KEY is not set — refusing to accept IPN. " +
        "Set your Paystack secret key on the server; credits will not " +
        "happen automatically until then."
    );
    return NextResponse.json({ error: "Webhook not configured" }, { status: 503 });
  }

  const rawBody = await req.text();

  if (!verifyPaystackSignature(rawBody, req.headers.get("x-paystack-signature"))) {
    console.warn("[paystack-webhook] rejected: bad or missing signature");
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let event: { event?: string; data?: PaystackTransaction };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Malformed body" }, { status: 400 });
  }

  const reference = typeof event?.data?.reference === "string" ? event.data.reference : "";

  /* A charge the gateway reports as failed, reversed or abandoned is closed on
     our side and never credited. Only a pending purchase is touched: a row
     that has already been credited stays credited. */
  if (event?.event === "charge.failed" || event?.event === "charge.reversed") {
    if (reference) {
      await markCoinPurchaseFailed(
        reference,
        `${event.event}: ${
          typeof event.data?.gateway_response === "string"
            ? event.data.gateway_response
            : "no reason"
        }`
      );
    }
    return NextResponse.json({ success: true, credited: false, note: "closed" });
  }

  /* Only a confirmed charge moves coins. charge.pending and everything else is
     acked and ignored — the client's own verify (and its pending-payment
     reconciliation) covers the not-yet-settled window, and the success event
     follows. */
  if (event?.event !== "charge.success" || !event.data) {
    return NextResponse.json({ success: true, credited: false, note: "ack" });
  }

  const tx = event.data;

  if (!reference) {
    console.warn("[paystack-webhook] charge.success with no reference — ignored");
    return NextResponse.json({ success: true, credited: false, note: "no reference" });
  }

  /* The owner: the server-created purchase record names it (resolved inside
     settleGatewayPayment), and for a legacy reference the gateway's metadata
     comes first, the reference format second. No owner anywhere → a policy
     rejection below, acked, and left for the reconciliation report rather than
     retried forever. */
  const metaUserId = typeof tx.metadata?.user_id === "string" ? tx.metadata.user_id : null;
  const userId = metaUserId ?? parseLegacyReference(reference)?.userId ?? null;

  let result: CreditResult;
  try {
    result = await settleGatewayPayment(tx, reference, userId);
  } catch (err) {
    console.error(
      "[paystack-webhook] settlement threw:",
      err instanceof Error ? err.message : "unknown error",
      `reference=${reference}`
    );
    return NextResponse.json(
      { error: "Payment confirmation is temporarily unavailable" },
      { status: 503 }
    );
  }

  if (!result.ok) {
    /* Transient settlement failures must be retried by Paystack. A 200 here
       would acknowledge a paid transaction whose coins have not been credited. */
    if (result.status >= 500) {
      return NextResponse.json(
        { error: "Payment confirmation is temporarily unavailable" },
        { status: 503 }
      );
    }
    /* Ack anyway: this is a policy rejection (tampered amount, unknown owner,
       currency drift), not a transient failure — Paystack must not retry it
       forever. The log line is the audit trail for support, and the
       reconciliation report surfaces the same payment for an admin decision. */
    console.warn(
      `[paystack-webhook] skipped credit for ${reference}: ${result.error}`
    );
    return NextResponse.json({ success: true, credited: false, reason: result.error });
  }

  console.log(
    `[paystack-webhook] ${result.alreadyCredited ? "replay" : "credited"} ` +
      `${result.coins} coins (balance ${result.balance}) reference=${reference}`
  );
  return NextResponse.json({
    success: true,
    credited: true,
    coins: result.coins,
    ...(result.alreadyCredited ? { replay: true } : {}),
  });
}
