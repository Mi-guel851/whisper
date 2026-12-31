import { NextRequest, NextResponse } from "next/server";

import { clientIp, consume } from "@/lib/apiGuard";
import {
  isValidPaymentReference,
  markCoinPurchaseFailed,
  reverseCoinPurchase,
} from "@/lib/paystack/purchase";
import { verifyPaystackTransaction } from "@/lib/paystack/server";
import { settleGatewayPayment } from "../credit";

/**
 * The callback URL Paystack redirects the buyer to after the HOSTED checkout —
 * which is every purchase made from the native app, and any web purchase made
 * through the same page.
 *
 * WHAT CHANGED, AND WHY
 *
 * This route used to be a signpost: a page that said "return to Whisper" and
 * left the actual confirmation to the app. That made settlement depend on the
 * app being alive, foregrounded and online at the moment the buyer came back —
 * and on a mobile browser hand-off that is exactly the thing that fails. A
 * buyer who paid and then closed the tab, swiped the browser away, killed the
 * app from the recents screen, or came back hours later had paid at the gateway
 * and received nothing until some other path happened to fire.
 *
 * Now the redirect itself settles. The reference in the query string is a
 * LOOKUP KEY and nothing more: money never moves because a URL said so. This
 * route asks Paystack's authenticated verify API what happened to the charge,
 * and only a `success` answer from the gateway runs the shared settlement chain
 * (`app/api/paystack/credit.ts`) — the same one /verify, the webhook and the
 * reconciliation sweep use, ending in the same idempotent database write. So
 * whichever path arrives first credits exactly once and the rest are replays.
 *
 * That closes the loop with NO client, NO app process and NO webhook:
 *
 *   hosted checkout completes → Paystack redirects here → verified → credited
 *
 * The webhook remains the path for a buyer who never comes back at all, and
 * `POST /api/paystack/sweep` is the provider-side backstop for a delivery that
 * never arrived. Three paths, one ledger, one credit.
 *
 * WHAT THIS PAGE MAY SAY
 *
 * Only a state word — credited, pending, failed, unconfirmed — never a balance,
 * never a coin quantity, never the reference echoed back. The URL is public and
 * anyone holding a reference could open it; the settlement is safe to trigger
 * from anywhere (it credits the row's owner), but the page must not become a
 * way to read someone's wallet.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ReturnState = "credited" | "replay" | "pending" | "failed" | "unconfirmed" | "unknown";

const COPY: Record<ReturnState, { title: string; body: string }> = {
  credited: {
    title: "Payment confirmed",
    body: "Your coins are in your wallet. Open Whisper to see them.",
  },
  replay: {
    title: "Payment already confirmed",
    body: "This payment was credited earlier. Nothing was charged twice.",
  },
  pending: {
    title: "Payment is being confirmed",
    body: "Your bank is still settling this payment. The coins are added automatically as soon as Paystack confirms it — you can close this page.",
  },
  failed: {
    title: "Payment did not complete",
    body: "Paystack reported no successful charge for this payment. If your bank shows a debit, it will be confirmed automatically once the charge settles.",
  },
  unconfirmed: {
    title: "Still checking",
    body: "We could not reach the payment provider just now. Nothing is lost: the coins are added automatically once the charge is confirmed.",
  },
  unknown: {
    title: "Back to Whisper",
    body: "Your payment status is checked securely before coins are added. Return to your wallet to see the result.",
  },
};

/* BOTH BINARIES, NO SCRIPT: the Expo app answers whisper://coins, the
   Capacitor shell answers whisperapp://coins (its handler routes it to
   /coins). One button cannot try both schemes without JS, and this page's
   CSP is script-free on purpose — so both are explicit links, primary
   first, plus the website. A dead scheme tap is a no-op in the browser,
   never an error page, and settlement above already happened server-side
   regardless of which link (if any) the buyer taps. Store-policy gating
   (shared/coinPurchasePolicy.ts) decides who reaches hosted checkout at
   all; this page only offers the way back. */
function page(state: ReturnState): string {
  const copy = COPY[state];
  const tone =
    state === "credited" || state === "replay" ? "#12a5fd" :
    state === "failed" ? "#f0616d" : "#8f8da8";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${copy.title}</title></head><body style="margin:0;background:#0b0b14;color:#fff;font:16px system-ui;min-height:100vh;display:grid;place-items:center"><main style="max-width:360px;padding:28px;text-align:center"><span style="display:block;width:52px;height:52px;margin:0 auto 20px;border-radius:26px;background:${tone}22;border:1px solid ${tone}66"></span><h1 style="font-size:22px;line-height:1.3;margin:0 0 12px">${copy.title}</h1><p style="color:#c8c6db;line-height:1.6;margin:0 0 24px">${copy.body}</p><a href="whisper://coins" style="display:block;padding:16px;border-radius:24px;color:white;text-decoration:none;background:linear-gradient(100deg,#12a5fd,#7656fa)">Return to Whisper</a><p style="margin:14px 0 0"><a href="whisperapp://coins" style="color:#c8c6db">Using the older Whisper app? Tap here</a></p><p style="margin:14px 0 0"><a href="/coins" style="color:#c8c6db">Use the website</a></p></main></body></html>`;
}

function render(state: ReturnState): NextResponse {
  return new NextResponse(page(state), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}

/** Paystack appends `?trxref=…&reference=…`; accept either spelling. */
function referenceFrom(req: NextRequest): string | null {
  const params = new URL(req.url).searchParams;
  for (const key of ["reference", "trxref"]) {
    const value = params.get(key);
    if (isValidPaymentReference(value)) return value;
  }
  return null;
}

async function settle(reference: string): Promise<ReturnState> {
  const outcome = await verifyPaystackTransaction(reference);

  if (outcome.kind === "unavailable") {
    console.warn("[paystack/return] gateway unavailable:", outcome.reason);
    return "unconfirmed";
  }
  if (outcome.kind === "pending") return "pending";
  if (outcome.kind === "failed") {
    /* A reversed charge was refunded after crediting: claw the coins back.
       Any other failure closes the pending record so the wallet screen
       stops offering it, and credits nothing. */
    if (outcome.transaction.status === "reversed") {
      const amount = Number(outcome.transaction.amount);
      if (Number.isSafeInteger(amount) && amount > 0) {
        await reverseCoinPurchase({
          reference,
          refundKey: `charge-reversed:${reference}`,
          refundAmountMinorUnits: amount,
          currency: String(outcome.transaction.currency || "NGN"),
          reason: "return callback reached a reversed charge",
        });
      }
      return "failed";
    }
    await markCoinPurchaseFailed(reference, "return callback reached a charge the gateway reports as unsuccessful");
    return "failed";
  }

  /* There is no session here, so the owner comes from evidence instead: the
     server-created purchase record (the settlement chain resolves it first), or
     — for a reference minted before that table existed — the gateway's own
     metadata and then the reference itself, which is exactly the chain the
     webhook uses. A URL cannot name an owner. */
  const result = await settleGatewayPayment(outcome.transaction, reference, null);
  if (!result.ok) {
    /* A policy rejection is final for the display; a transient failure is not,
       and the webhook / sweep will still settle it. */
    if (result.status >= 500) {
      console.warn("[paystack/return] settlement unavailable:", result.error);
      return "unconfirmed";
    }
    console.warn(`[paystack/return] skipped credit for ${reference}: ${result.error}`);
    return "failed";
  }
  return result.alreadyCredited ? "replay" : "credited";
}

async function handle(req: NextRequest): Promise<NextResponse> {
  const reference = referenceFrom(req);
  if (!reference) return render("unknown");

  try {
    /* One gateway call and, at most, one credit per request. Paced by IP so a
       loop over references cannot become a verify flood; a throttled request
       still gets a page (the webhook and the sweep are unaffected). */
    if (await consume("paystack-return", clientIp(req.headers), 30, 60_000)) {
      return render("unconfirmed");
    }
    return render(await settle(reference));
  } catch (err) {
    console.error("[paystack/return]", err instanceof Error ? err.message : "unknown error");
    return render("unconfirmed");
  }
}

export async function GET(req: NextRequest) {
  return handle(req);
}

/* Paystack only ever redirects with GET; POST is here so a scheduler or a
   manual recovery can hit the same logic with an explicit reference. */
export async function POST(req: NextRequest) {
  return handle(req);
}
