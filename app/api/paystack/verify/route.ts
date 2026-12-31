import { NextRequest, NextResponse, after } from "next/server";
import { createClient } from "@supabase/supabase-js";

import { clientIp, consumeMulti, rateLimitedResponse } from "@/lib/apiGuard";
import {
  PurchaseError,
  getCoinPurchase,
  fulfillCoinPurchase,
  isValidPaymentReference,
  markCoinPurchaseFailed,
  reverseCoinPurchase,
} from "@/lib/paystack/purchase";
import { verifyPaystackTransaction } from "@/lib/paystack/server";
import { sweepOpportunistically } from "@/lib/paystack/settleSweep";
import { settleGatewayPayment } from "../credit";

/**
 * Browser-side verification: the Paystack iframe's callback asks "was that
 * payment real?" and the coins are released here.
 *
 * This is the fast, user-visible path — but it is not the only one.
 * /api/paystack/webhook credits the same transaction the moment Paystack
 * confirms it, with or without this tab; /api/paystack/return settles a hosted
 * checkout the moment the buyer is redirected back to us; both clients re-verify
 * any payment they started and never saw settled; and every request through
 * here also opportunistically sweeps the account's recent successful charges
 * for one that was never credited (lib/paystack/settleSweep.ts). Every path runs
 * the same settlement chain (../credit.ts) and lands on the same idempotent
 * database write, so a payment is credited exactly once no matter which path —
 * or how many — arrive.
 *
 * ORDER OF CHECKS, DELIBERATELY
 *
 *   1. Session. No anonymous verification: a reference is not a bearer token.
 *   2. Purchase ownership, BEFORE the gateway call. If the reference belongs to
 *      a server-created purchase for another account, the answer is 403 without
 *      spending a Paystack API call or revealing whether the charge exists.
 *   3. The gateway. Its verdict is the only proof the money moved.
 *   4. Settlement, which re-checks ownership, amount and currency and credits
 *      exactly once.
 *
 * NOTHING SECRET: the request carries the user's session JWT (identity + rate
 * bucket) and a reference; the body says nothing about who the caller is, the
 * price or the quantity. The secret key stays server-side.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const raw = await req.text();
    if (raw.length > 4096) {
      return NextResponse.json({ error: "Request too large" }, { status: 413 });
    }
    let reference: unknown;
    try {
      reference = (JSON.parse(raw || "{}") as { reference?: unknown }).reference;
    } catch {
      return NextResponse.json({ error: "Malformed request" }, { status: 400 });
    }

    if (!isValidPaymentReference(reference)) {
      return NextResponse.json({ error: "Missing reference" }, { status: 400 });
    }

    const authHeader = req.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const supabaseAuth = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    );
    const {
      data: { user },
      error: userError,
    } = await supabaseAuth.auth.getUser(authHeader.slice("Bearer ".length));

    if (userError || !user) {
      return NextResponse.json({ error: "Invalid session" }, { status: 401 });
    }

    /* A verification costs a Paystack API call and, on success, a credit. Pace
       it per user so a stuck client (or an attacker probing references) cannot
       hammer Paystack or re-run verify in a loop. A legitimate double-tap is
       well inside this; the database's reference guard is what actually stops
       a double credit. */
    const verifyGuard = await consumeMulti(
      "paystack-verify",
      [`u:${user.id}`, clientIp(req.headers)],
      10,
      60_000
    );
    if (verifyGuard) return rateLimitedResponse(verifyGuard);

    /* Ownership before the gateway: a recorded purchase is bound to the account
       that opened it. A legacy reference falls through to the metadata/reference
       chain after Paystack answers. */
    let purchase: Awaited<ReturnType<typeof getCoinPurchase>> = null;
    try {
      purchase = await getCoinPurchase(reference);
      if (purchase && purchase.user_id !== user.id) {
        return NextResponse.json(
          { error: "Payment does not belong to this account" },
          { status: 403 }
        );
      }
    } catch (err) {
      if (err instanceof PurchaseError) {
        console.error("[paystack/verify] purchase lookup failed:", err.code);
        return NextResponse.json(
          { error: "Payment confirmation is temporarily unavailable" },
          { status: 503 }
        );
      }
      throw err;
    }

    /* Somebody is using the payment system, so this is the moment to look for
       a charge that was paid and never settled — a lost callback, a webhook that
       never arrived, an app killed on the way back. Bounded, throttled and
       deferred past the response (`after`), so the caller's confirmation is
       never delayed by it. See lib/paystack/settleSweep.ts. */
    after(() => sweepOpportunistically());

    // An atomic, already-credited purchase is a durable receipt. A later gateway
    // outage must not make a completed credit look unsuccessful in the app.
    if (purchase?.status === "credited" && purchase.credited_at) {
      const receipt = await fulfillCoinPurchase({ reference, amountMinorUnits: purchase.amount_minor_units, currency: purchase.currency });
      return NextResponse.json({ success: true, balance: receipt.balance, coins: receipt.coins, replay: true });
    }
    const outcome = await verifyPaystackTransaction(reference);

    if (outcome.kind === "unavailable") {
      /* A gateway lookup failure is not proof of a failed charge. Retain the
         client's pending reference and let retries / the signed webhook settle
         it. */
      console.warn("[paystack/verify] gateway unavailable:", outcome.reason);
      return NextResponse.json(
        { error: "Payment confirmation is temporarily unavailable" },
        { status: 503 }
      );
    }

    if (outcome.kind === "pending") {
      /* Still settling (bank transfer, USSD, a slow card): not a failure. The
         page keeps the payment pending and re-verifies on the next visit — and
         the webhook credits it the instant Paystack flips it to success, even
         if the user never comes back to this tab. */
      return NextResponse.json(
        {
          success: false,
          pending: true,
          error: "Payment is being confirmed — coins will be added automatically.",
        },
        { status: 202 }
      );
    }

    if (outcome.kind === "failed") {
      /* A reversed charge was refunded: claw the coins back rather than
         merely closing the record. The amount is the gateway's own. */
      if (outcome.transaction.status === "reversed") {
        const amount = Number(outcome.transaction.amount);
        if (Number.isSafeInteger(amount) && amount > 0) {
          try {
            await reverseCoinPurchase({
              reference,
              refundKey: `charge-reversed:${reference}`,
              refundAmountMinorUnits: amount,
              currency: String(outcome.transaction.currency || "NGN"),
              reason: "gateway verify reported a reversed charge",
            });
          } catch (err) {
            console.error(
              "[paystack/verify] reversal failed:",
              err instanceof Error ? err.message : "unknown error"
            );
            return NextResponse.json(
              { error: "Payment confirmation is temporarily unavailable" },
              { status: 503 }
            );
          }
        }
        return NextResponse.json(
          { error: "Payment was refunded and reversed", definitiveFailure: true },
          { status: 400 }
        );
      }
      await markCoinPurchaseFailed(reference, "gateway verify reported no successful charge");
      return NextResponse.json({ error: "Payment not successful", definitiveFailure: true }, { status: 400 });
    }

    /* One settlement chain, shared with the webhook and admin recovery:
       ownership, currency, recorded amount, then the idempotent credit. */
    const result = await settleGatewayPayment(outcome.transaction, reference, user.id);

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({
      success: true,
      balance: result.balance,
      coins: result.coins,
      ...(result.alreadyCredited ? { replay: true } : {}),
    });
  } catch (err) {
    /* The caller sees a sentence; the deployment log sees the reason. Never the
       key, never a stack trace in the response. */
    console.error(
      "[paystack/verify] unhandled:",
      err instanceof Error ? err.message : "unknown error"
    );
    return NextResponse.json(
      { error: "Payment confirmation is temporarily unavailable" },
      { status: 503 }
    );
  }
}
