import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

import { clientIp, consumeMulti, rateLimitedResponse } from "@/lib/apiGuard";
import { initializeHostedCheckout, paystackConfigured } from "@/lib/paystack/server";
import { MASKED_EMAIL } from "@/lib/paystack/shared";
import { siteOrigin } from "@/lib/siteUrl";
import {
  PurchaseError,
  createCoinPurchase,
  assertPaymentSettlementReady,
  type CoinPurchase,
} from "@/lib/paystack/purchase";

/**
 * Open a coin purchase.
 *
 * THE CLIENT ASKS FOR A QUANTITY. IT NEVER NAMES A PRICE.
 *
 * Body:    { coins: number, region?: "ngn" | "usd_via_ngn" }
 * Returns: { reference, coins, amountKobo, currency, email, region }
 *
 * The server prices the quantity from the central rate (lib/coins.ts), freezes
 * that amount, the owner and the quantity on a `coin_purchases` row, and hands
 * back the reference the checkout must use. Settlement (verify, webhook, admin
 * recovery) compares the gateway's numbers against that row — so the amount
 * the buyer was quoted is the amount that must arrive, and a client that lies
 * about the price cannot cheapen a purchase.
 *
 * `region` selects which price list applies. It is accepted from the client
 * because the buyer's country comes from their profile and only the *higher*
 * USD list can be claimed dishonestly — claiming it never buys more coins for
 * less money. The resulting amount is still computed here, from the server's
 * own rate, never taken from the request.
 *
 * WHY THIS ENDPOINT EXISTS AT ALL
 *
 * A payment whose only Whisper-side record is the browser's localStorage is a
 * payment that cannot be reconciled. This route is what makes every checkout
 * visible to the server before money moves, which is what lets the webhook,
 * the fallback verifier and the admin recovery tool all agree about it.
 *
 * NOTHING SECRET LEAVES: the response carries a reference and a public price.
 * The secret key stays here; the public key is already in the client bundle.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 4_096;

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(req: NextRequest) {
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) {
      return noStore({ error: "Request too large" }, 413);
    }

    let body: { coins?: unknown; region?: unknown; hosted?: unknown };
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return noStore({ error: "Malformed request" }, 400);
    }

    const authHeader = req.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return noStore({ error: "Not authenticated" }, 401);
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
      return noStore({ error: "Invalid session" }, 401);
    }

    /* Opening a checkout is cheap for the user and not free for the server: it
       writes a row and reads the FX feed. Bound it per account and per IP. */
    const guard = await consumeMulti(
      "paystack-initialize",
      [`u:${user.id}`, clientIp(req.headers)],
      20,
      60_000
    );
    if (guard) return rateLimitedResponse(guard);

    const coins = typeof body.coins === "number" ? body.coins : Number(body.coins);
    /* Whole coins only. A fractional quantity is refused rather than truncated:
       the buyer typed a number, and charging them for a different one — even by
       less than a coin — is not a decision this endpoint should make silently. */
    if (!Number.isSafeInteger(coins) || coins <= 0) {
      return noStore({ error: "Enter a whole number of coins." }, 400);
    }

    const region = body.region === "usd_via_ngn" ? "usd_via_ngn" : "ngn";

    let purchase: CoinPurchase;
    try {
      if (!paystackConfigured()) return noStore({ error: "Payments are temporarily unavailable." }, 503);
      await assertPaymentSettlementReady();
      purchase = await createCoinPurchase({
        userId: user.id,
        coins,
        region,
        billingEmail: user.email ?? null,
      });
    } catch (err) {
      if (err instanceof PurchaseError) {
        if (err.status >= 500) {
          console.error("[paystack/initialize] failed:", err.code);
          return noStore({ error: "Payments are temporarily unavailable." }, err.status);
        }
        return noStore({ error: err.message }, err.status);
      }
      console.error("[paystack/initialize] threw:", err instanceof Error ? err.message : err);
      return noStore({ error: "Payments are temporarily unavailable." }, 503);
    }

    let authorizationUrl: string | undefined;
    if (body.hosted === true) {
      /* The hosted-checkout callback returns to the canonical public origin
         (https://whi-sper.me in production — see lib/siteUrl.ts). The path is
         unchanged, so a Paystack dashboard entry already pointing at
         /api/paystack/return stays valid; only the host moves. */
      const site = siteOrigin();
      if (!site.startsWith("https://")) return noStore({ error: "Payments are temporarily unavailable." }, 503);
      try {
        authorizationUrl = await initializeHostedCheckout({ reference: purchase.reference,
          amount: purchase.amount_minor_units, currency: purchase.currency, email: MASKED_EMAIL,
          userId: user.id, coins: purchase.coins, region: purchase.region,
          callbackUrl: new URL("/api/paystack/return", site).href });
      } catch (err) {
        /* The gateway refused to open a checkout. The provider's own words
           ("Invalid reference", "Invalid email", "Amount too small") are the
           only thing that explains this class of "payments gateway error", so
           they are logged verbatim — and never returned to the client, which
           gets the curated sentence. The purchase row stays pending and expires
           with the rest; nothing was charged. */
        console.error(
          "[paystack/initialize] hosted checkout refused:",
          err instanceof Error ? err.message : "unknown error",
          `reference=${purchase.reference}`
        );
        return noStore({ error: "Payments are temporarily unavailable." }, 503);
      }
    }
    return noStore({
      ...(authorizationUrl ? { authorizationUrl } : {}),
      reference: purchase.reference,
      coins: purchase.coins,
      /* Kobo, exactly as Paystack records it. The native SDK expects naira and
         divides by 100 itself; the web inline SDK takes kobo directly. */
      amountKobo: purchase.amount_minor_units,
      currency: purchase.currency,
      region: purchase.region,
      /* The account bills through one masked address; sending the buyer's real
         address produces a charge the legacy chain refuses after the money has
         moved. */
      email: MASKED_EMAIL,
    });
  } catch (err) {
    console.error(
      "[paystack/initialize] unhandled:",
      err instanceof Error ? err.message : "unknown error"
    );
    return noStore({ error: "Payments are temporarily unavailable." }, 503);
  }
}
