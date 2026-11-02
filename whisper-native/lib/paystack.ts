import { useCallback, useContext, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { PaystackContext } from "react-native-paystack-webview";

import { apiBase } from "./feed";
import { HARD_CAP_COIN_PURCHASE, MASKED_EMAIL, MIN_COIN_PURCHASE, chargeKoboForCoins, isPurchasableCoinAmount, type ChargeRegion } from "./coins";
import { type CountryInfo, fetchLiveRatesPerUsd, getCountryInfo, localPriceForCoins } from "./currency";
import { authRequest, supabase } from "./supabase";

/**
 * Buying coins.
 *
 * THE MONEY PATH IS THE SERVER'S, ALL OF IT.
 *
 * The Paystack checkout can only ever give us a reference — the browser/WebView
 * callback is just a hint that something happened. Coins are credited by
 * `/api/paystack/verify`, which re-reads the transaction from Paystack with the
 * secret key and runs the ownership/currency/package/amount/email rule chain
 * before calling the service-role `credit_verified_payment`. That function is
 * idempotent on the reference, so a double tap, a retry, or the IPN webhook
 * arriving at the same moment credits exactly once.
 *
 * There is deliberately no client-side credit anywhere in this file — not even
 * as a fallback. `purchase_whisper_coins`, which used to credit arbitrary
 * amounts to whoever called it, was revoked by 202609070001 §S1 precisely
 * because a "convenient" client-side credit is an infinite-money bug.
 *
 * TWO DETAILS THAT LOOK LIKE TYPOS AND ARE NOT
 *
 *  1. `email` is `MASKED_EMAIL`, not the signed-in user's address. This
 *     Paystack account bills through one masked address, and `settleVerifiedPayment`
 *     rejects a charge whose customer email is anything else. Sending the real
 *     address produces a charge the server refuses *after* the money moved.
 *  2. The amount handed to `popup.checkout` is in NAIRA, not kobo.
 *     `react-native-paystack-webview` (v5) converts to the minor unit itself
 *     (`config.amount * 100`, see its `production/lib/utils.js`), unlike the
 *     web's inline `PaystackPop`, which takes kobo. Passing kobo here was the
 *     bug that asked people for ₦100,000 for the ₦1,000 pack — a double ×100.
 *     `chargeFor` still reports `amountKobo` for the server's amount check;
 *     only the value given to the SDK is the naira figure.
 */

/** The 15-minute window a reference stays valid; also Paystack's own expiry. */
const REFERENCE_PREFIX = "whisper";

/** Said in one place: no key in this build, so there is nothing to charge with. */
const PAYMENTS_UNAVAILABLE =
  "Payments aren't configured in this build. Set EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY to enable the store.";

export type PurchaseOutcome =
  | { kind: "credited"; balance: number; coins: number }
  | { kind: "pending" }
  | { kind: "cancelled" }
  | { kind: "rejected"; error: string }
  | { kind: "network"; error: string };

/** The reference is what the server verifies against; it must be unique. */
export function buildReference(userId: string, coins: number): string {
  const stamp = Date.now();
  const random = Math.random().toString(36).slice(2, 8);
  return `${REFERENCE_PREFIX}_${userId}_${coins}_${stamp}_${random}`;
}

/**
 * The charge for a CUSTOM COIN QUANTITY, in kobo — the web's
 * `chargeKoboForCoins` (lib/coins.ts), verbatim.
 *
 * The Paystack account behind this app has only the NGN channel active (USD
 * requires a separate international-payments approval), so every charge goes
 * out in naira — international cards work and the card network converts. The
 * `region` in the charge metadata records which price list the amount came
 * from, and the verify route recomputes the expected amount from the same
 * central rate for the same quantity.
 */
export function chargeForCoins(coins: number, country: CountryInfo, ngnPerUsd = 1550) {
  const region: ChargeRegion = country.ngnRegion ? "ngn" : "usd_via_ngn";
  const amountKobo = chargeKoboForCoins(coins, region, ngnPerUsd);
  return {
    /** What Paystack will record, and what `/api/paystack/verify` checks. */
    amountKobo,
    /** What the SDK is given — it applies the ×100 itself. */
    amountNaira: amountKobo / 100,
    region,
    currency: "NGN" as const,
    ngnPerUsd,
  };
}

/**
 * Where the buyer is and what a coin quantity costs them — the web's pricing
 * state on `/premium`: the country they gave at signup
 * (`profiles.country_code`, no IP guessing, no picker) and live FX from the
 * site. `priceForCoins` is the string the store shows; `country`/`rates` are
 * what `purchase` charges with.
 */
export function useCoinPricing(userId: string | null | undefined) {
  const [country, setCountry] = useState<CountryInfo>(getCountryInfo(null));
  const [rates, setRates] = useState<Record<string, number> | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [profile, live] = await Promise.all([
        userId
          ? supabase.from("profiles").select("country_code").eq("id", userId).maybeSingle()
          : Promise.resolve({ data: null }),
        fetchLiveRatesPerUsd(),
      ]);
      if (!alive) return;
      const code = (profile.data as { country_code?: string | null } | null)?.country_code ?? null;
      setCountry(getCountryInfo(code));
      setRates(live.rates);
      setReady(true);
    })();
    return () => {
      alive = false;
    };
  }, [userId]);

  const priceForCoins = useCallback(
    (coins: number) => localPriceForCoins(coins, country, rates),
    [country, rates]
  );

  return { country, rates, ready, priceForCoins };
}

/**
 * Confirms a reference with the deployment and returns what actually happened.
 *
 * `202` means "still settling" (a bank transfer, USSD, a slow card) and is not
 * a failure: the webhook credits it the moment Paystack flips it to success,
 * whether or not this app is still open.
 */
export async function verifyReference(
  reference: string,
  accessToken: string
): Promise<PurchaseOutcome> {
  try {
    const res = await fetch(`${apiBase()}/api/paystack/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ reference }),
    });

    const json = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      pending?: boolean;
      balance?: number;
      coins?: number;
      error?: string;
    };

    if (res.status === 202 || json.pending) return { kind: "pending" };

    if (!res.ok || !json.success) {
      return {
        kind: "rejected",
        error: json.error || "We couldn't confirm that payment.",
      };
    }

    return { kind: "credited", balance: Number(json.balance ?? 0), coins: Number(json.coins ?? 0) };
  } catch {
    /* A lost confirm is not a lost payment: the reference stays re-verifiable,
       and the webhook is the backstop. */
    return { kind: "network", error: "We couldn't reach the server to confirm that payment." };
  }
}

/**
 * The checkout hook.
 *
 * `purchase(coins)` opens the Paystack sheet for a whole coin quantity and
 * resolves when the user has either finished or dismissed it. Callers get a
 * `PurchaseOutcome` in every path — including cancel — so a screen can always
 * leave its spinner behind. The quantity is validated against the purchasable
 * range before the sheet opens; the server re-checks it at settlement.
 */
export function useCoinPurchase() {
  /* The context, not `usePaystack()`.
   *
   * `usePaystack()` throws "usePaystack must be used within a PaystackProvider"
   * when there is no provider above it, and `app/_layout.tsx` deliberately
   * mounts the provider only when a public key is configured. Calling that hook
   * unconditionally is what turned "no payment key in this build" into a crash
   * the moment the Coin Store opened: the error boundary caught it and the
   * screen died. Reading the context tolerates a missing provider and reports
   * the real reason through `unavailableReason`, which every coin screen
   * already renders. */
  const context = useContext(PaystackContext);
  const popup = context?.popup;
  const [busyCoins, setBusyCoins] = useState<number | null>(null);

  const purchase = useCallback(
    async (coins: number, pricing: { country: CountryInfo; rates: Record<string, number> | null }): Promise<PurchaseOutcome> => {
      if (!popup) {
        return { kind: "rejected", error: PAYMENTS_UNAVAILABLE };
      }

      if (!isPurchasableCoinAmount(coins)) {
        return { kind: "rejected", error: `Enter a whole number of at least ${MIN_COIN_PURCHASE.toLocaleString()} coins.` };
      }

      /* Product rule is minimum-only, but ONE payment cannot settle more
         than the hard cap (the DB guard and Paystack's per-transaction limit
         both sit there) — refuse before the sheet opens; the server re-checks. */
      if (coins > HARD_CAP_COIN_PURCHASE) {
        return {
          kind: "rejected",
          error: `A single payment can settle at most ${HARD_CAP_COIN_PURCHASE.toLocaleString()} coins — split a larger purchase into multiple payments.`,
        };
      }

      let session: Session | null = null;
      try {
        const result = await authRequest("getSession", () => supabase.auth.getSession());
        session = result.data.session;
      } catch (error) {
        console.warn("[paystack] could not read the signed-in session:", error);
        return { kind: "rejected", error: "Couldn't confirm your sign-in. Please try again." };
      }

      if (!session?.user) {
        return { kind: "rejected", error: "You need to be signed in to buy coins." };
      }

      const reference = buildReference(session.user.id, coins);
      const charge = chargeForCoins(coins, pricing.country, pricing.rates?.NGN ?? 1550);
      setBusyCoins(coins);

      return new Promise<PurchaseOutcome>((resolve) => {
        let settled = false;

        /* One resolve per checkout. Paystack can fire `onCancel` after
           `onSuccess` on some Android WebView dismissals, and a second resolve
           would double-report a credited purchase as cancelled. */
        const finish = (outcome: PurchaseOutcome) => {
          if (settled) return;
          settled = true;
          setBusyCoins(null);
          resolve(outcome);
        };

        try {
          popup.checkout({
            email: MASKED_EMAIL,
            /* Naira: the SDK multiplies by 100 before it reaches Paystack. */
            amount: charge.amountNaira,
            reference,
            metadata: {
              coins,
              region: charge.region,
              user_id: session.user.id,
            },
            onSuccess: async () => {
              finish(await verifyReference(reference, session.access_token));
            },
            onCancel: () => finish({ kind: "cancelled" }),
            onError: (error: { message?: string }) =>
              finish({ kind: "rejected", error: error?.message || "The payment couldn't be started." }),
          });
        } catch {
          finish({ kind: "rejected", error: "Couldn't open the payment window." });
        }
      });
    },
    [popup]
  );

  /* Whether checkout can open at all. The public key is a build-time value, so
     this is knowable before the first tap — which is what makes it a warning on
     the screen rather than an error after it. `popup` is the second half of the
     answer: a key that reached the bundle but never mounted the provider (a
     stale native build, a crashed provider) is still no checkout. */
  const ready = Boolean(process.env.EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY && popup);

  return {
    purchase,
    busyCoins,
    ready,
    unavailableReason: ready ? null : PAYMENTS_UNAVAILABLE,
  };
}

/** A sentence for each outcome, so every screen says the same things. */
export function describeOutcome(outcome: PurchaseOutcome, coins: number): { message: string; tone: "success" | "info" | "error" } {
  switch (outcome.kind) {
    case "credited":
      return { message: `🎉 ${outcome.coins || coins} Whisper Coins added to your wallet!`, tone: "success" };
    case "pending":
      return {
        message: "Your payment is being confirmed — coins will be added automatically.",
        tone: "info",
      };
    case "cancelled":
      return { message: "Payment cancelled. No coins were added.", tone: "info" };
    case "network":
      return { message: "We couldn't confirm your payment yet — we'll keep checking.", tone: "error" };
    default:
      return { message: outcome.error, tone: "error" };
  }
}
