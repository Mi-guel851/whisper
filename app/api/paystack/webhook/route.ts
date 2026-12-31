import { NextRequest, NextResponse } from "next/server";

import { verifyPaystackSignature } from "@/lib/paystack/signature";
import {
  PurchaseError,
  isValidPaymentReference,
  markCoinPurchaseFailed,
  reverseCoinPurchase,
} from "@/lib/paystack/purchase";
import { paystackConfigured, paystackModeProblem } from "@/lib/paystack/server";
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
 * A `charge.failed` event closes a pending purchase record and credits
 * nothing. A `refund.processed` (or a reversed charge) CLAWS BACK the coins
 * the refund paid for, idempotently per refund — keeping both the money and
 * the coins is the one outcome a refund must never produce. Both are acked
 * only after the write commits; a transient failure answers 503 so
 * Paystack retries the delivery instead of losing the reversal.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 256 * 1024;

export async function POST(req: NextRequest) {
  if (!paystackConfigured()) {
    console.error(
      "[paystack-webhook] refusing to accept IPN: " +
        (paystackModeProblem() ?? "Paystack is not configured") +
        ". Credits will not happen automatically until this is fixed."
    );
    return NextResponse.json({ error: "Webhook not configured" }, { status: 503 });
  }

  /* Bounded read: the signature check needs the raw body, but an unbounded
     body is a memory-exhaustion lever on a public URL. Real Paystack
     events are a few kilobytes. */
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Body too large" }, { status: 413 });
  }
  const rawBody = await req.text();
  if (rawBody.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Body too large" }, { status: 413 });
  }

  if (!verifyPaystackSignature(rawBody, req.headers.get("x-paystack-signature"))) {
    console.warn("[paystack-webhook] rejected: bad or missing signature");
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let event: {
    event?: string;
    data?: PaystackTransaction & {
      id?: unknown;
      amount?: unknown;
      deducted_amount?: unknown;
      currency?: unknown;
      transaction_reference?: unknown;
      transaction?: { reference?: unknown; amount?: unknown; currency?: unknown } | string | null;
    };
  };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Malformed body" }, { status: 400 });
  }

  const reference = typeof event?.data?.reference === "string" ? event.data.reference : "";

  /* A charge the gateway reports as failed is closed on our side and never
     credited. Only a pending purchase is touched: a row that has already
     been credited stays credited (a failed ATTEMPT after a success is not
     a refund). */
  if (event?.event === "charge.failed") {
    if (reference) {
      await markCoinPurchaseFailed(
        reference,
        `charge.failed: ${
          typeof event.data?.gateway_response === "string"
            ? event.data.gateway_response
            : "no reason"
        }`
      );
    }
    return NextResponse.json({ success: true, credited: false, note: "closed" });
  }

  /* REFUNDS AND REVERSALS claw the coins back.
   *
   * refund.processed is the documented terminal refund event; its payload
   * is a REFUND object, not a transaction: data.reference is the refund's
   * own reference and the original charge is data.transaction.reference
   * (some payload shapes carry data.transaction_reference instead). The
   * refunded amount is data.amount / data.deducted_amount in minor units.
   * charge.reversed carries the transaction itself, fully reversed.
   *
   * The clawback is idempotent per refund key and proportional for partial
   * refunds (reverse_coin_purchase, 202612310009). A transient failure
   * answers 503 so Paystack retries; acking a refund we failed to reverse
   * would leave the buyer with both the money and the coins. */
  if (event?.event === "refund.processed" || event?.event === "charge.reversed") {
    const data = event.data ?? {};
    const txRef =
      event.event === "charge.reversed"
        ? reference
        : typeof data.transaction === "object" && data.transaction &&
            typeof data.transaction.reference === "string"
          ? data.transaction.reference
          : typeof data.transaction_reference === "string"
            ? data.transaction_reference
            : typeof data.transaction === "string"
              ? data.transaction
              : "";
    const refundAmountRaw =
      event.event === "charge.reversed" ? data.amount : data.amount ?? data.deducted_amount;
    const refundAmount =
      typeof refundAmountRaw === "number"
        ? refundAmountRaw
        : typeof refundAmountRaw === "string" && /^\d+$/.test(refundAmountRaw)
          ? Number(refundAmountRaw)
          : NaN;
    const refundCurrency = String(
      data.currency ??
        (typeof data.transaction === "object" && data.transaction
          ? data.transaction.currency
          : "") ??
        ""
    ).toUpperCase();
    const refundKey =
      event.event === "charge.reversed"
        ? `charge-reversed:${txRef}`
        : typeof data.reference === "string" && data.reference
          ? `refund:${data.reference}`
          : Number.isSafeInteger(Number(data.id)) && Number(data.id) > 0
            ? `refund-id:${Number(data.id)}`
            : "";
    if (!isValidPaymentReference(txRef) || !refundKey ||
        !Number.isSafeInteger(refundAmount) || refundAmount <= 0) {
      /* Signed but unresolvable: ack (retrying cannot fix the shape) and
         leave a loud log line for the operator's reconciliation. */
      console.warn(
        `[paystack-webhook] ${event.event} could not be resolved to a purchase ` +
          `(txRef=${txRef || "none"} amount=${String(refundAmountRaw)}); manual review required`
      );
      return NextResponse.json({ success: true, credited: false, note: "refund unresolved" });
    }
    try {
      const reversed = await reverseCoinPurchase({
        reference: txRef,
        refundKey,
        refundAmountMinorUnits: refundAmount,
        currency: refundCurrency || "NGN",
        reason: event.event,
      });
      console.log(
        `[paystack-webhook] ${event.event} ${reversed.alreadyProcessed ? "replay" : "reversed"} ` +
          `${reversed.coinsClawed} coins reference=${txRef}`
      );
      return NextResponse.json({
        success: true,
        credited: false,
        reversed: true,
        coinsClawed: reversed.coinsClawed,
        ...(reversed.alreadyProcessed ? { replay: true } : {}),
      });
    } catch (err) {
      if (err instanceof PurchaseError && err.status < 500) {
        console.warn(`[paystack-webhook] refund rejected for ${txRef}: ${err.message}`);
        return NextResponse.json({ success: true, credited: false, note: "refund rejected" });
      }
      console.error(
        "[paystack-webhook] refund reversal failed:",
        err instanceof Error ? err.message : "unknown error",
        `reference=${txRef}`
      );
      return NextResponse.json(
        { error: "Payment confirmation is temporarily unavailable" },
        { status: 503 }
      );
    }
  }

  /* Refund lifecycle and dispute notices move no coins by themselves: a
     pending/processing refund has not returned money yet, a failed refund
     means the money stayed, and a dispute is decided by its resolution
     (which arrives as a refund/reversal when the buyer wins). Log them so
     the operator can see them; ack so Paystack does not retry. */
  if (
    event?.event?.startsWith("refund.") ||
    event?.event?.startsWith("charge.dispute")
  ) {
    console.warn(
      `[paystack-webhook] ${event.event} reference=${reference || "none"} — no coin movement; monitor for a terminal refund event`
    );
    return NextResponse.json({ success: true, credited: false, note: "ack" });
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
  /* Null: the settlement chain names the owner from the purchase record,
     or from the gateway metadata/reference for a legacy charge. Deriving
     it here from client-set metadata let a tampered metadata.user_id
     veto a recorded purchase's credit on every session-less path. */
  const userId = null;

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
