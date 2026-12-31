import { useCallback, useEffect, useRef, useState } from "react";
import { armForegroundInterval } from "./foregroundInterval";
import { AppState, Linking, Platform } from "react-native";
import { isOnline, onReconnect } from "./net";
import { paymentVerification } from "../../shared/paymentVerification";
import {
  COIN_PURCHASE_UNAVAILABLE_MESSAGE,
  externalCoinPurchaseAllowed,
} from "../../shared/coinPurchasePolicy";
import { forgetCoinPayment, pendingCoinPayments, rememberCoinPayment } from "./pendingCoinPayments";
import type { Session } from "@supabase/supabase-js";

import { apiBase } from "./feed";
import { HARD_CAP_COIN_PURCHASE, MASKED_EMAIL, MIN_COIN_PURCHASE, chargeKoboForCoins, isPurchasableCoinAmount, type ChargeRegion } from "./coins";
import { type CountryInfo, fetchLiveRatesPerUsd, getCountryInfo, localPriceForCoins } from "./currency";
import { authRequest, supabase } from "./supabase";

/** Native checkout is created by the server and opened on Paystack's HTTPS
 * page. Payment callbacks never credit coins; verification/webhooks do. */

/** The 15-minute window a reference stays valid; also Paystack's own expiry. */
const REFERENCE_PREFIX = "whisper";

/** Said in one place: no key in this build, so there is nothing to charge with. */
const PAYMENTS_UNAVAILABLE =
  "Payments aren't available right now. Please try again later.";

/**
 * Store-policy gate (shared/coinPurchasePolicy.ts): external Paystack
 * checkout only in a directly distributed Android build that declares it.
 * A Play/App Store build — and any build that declares nothing — shows no
 * prices and no checkout; balance, history, transfers and spending coins
 * already owned keep working. The server enforces the same boundary.
 */
export function coinPurchasesAllowed(): boolean {
  return externalCoinPurchaseAllowed({
    surface: "native",
    platform: Platform.OS,
    distribution: process.env.EXPO_PUBLIC_WHISPER_DISTRIBUTION,
  });
}

export type PurchaseOutcome =
  | { kind: "credited"; balance: number; coins: number }
  | { kind: "pending" }
  | { kind: "cancelled" }
  | { kind: "rejected"; error: string; terminal?: boolean }
  | { kind: "network"; error?: string };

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

/** What the server said when a checkout could not be prepared, kept as a
 *  discriminated result instead of a bare `null`.
 *
 *  The previous version collapsed EVERY failure — an expired session, a rate
 *  limit, "you already have several payments open", a server with no Paystack
 *  key, a network timeout — into one sentence: "Checkout is temporarily
 *  unavailable." That is the "payments gateway error" a buyer cannot act on and
 *  an operator cannot triage: it says nothing about whether signing in again,
 *  waiting a minute, or closing an abandoned checkout would fix it. The status
 *  and the server's own curated message are both available here, so the wallet
 *  can say which one it is. */
export type StartCheckout =
  | { ok: true; authorizationUrl: string; reference: string; amountKobo: number; region: ChargeRegion }
  | { ok: false; status: number; error: string | null };

/** The server's message when it sent one, else a cause-specific sentence. */
export function describeStartFailure(failure: { status: number; error: string | null }): string {
  const message = typeof failure.error === "string" && failure.error.trim() ? failure.error.trim() : null;
  if (failure.status === 0) {
    return "We couldn't reach Whisper to start your payment. Check your connection and try again.";
  }
  if (failure.status === 403 && message) return message;
  if (failure.status === 401 || failure.status === 403) {
    return "Your session has expired. Sign in again to buy coins.";
  }
  if (failure.status === 429) {
    return message ?? "Payments are busy right now. Try again in a minute.";
  }
  if (failure.status === 400 || failure.status === 409 || failure.status === 422) {
    return message ?? "That purchase could not be started. Check the amount and try again.";
  }
  if (failure.status >= 500) {
    return message ?? PAYMENTS_UNAVAILABLE;
  }
  return message ?? "We couldn't start that purchase. Please try again.";
}

/** Do not launch a gateway unless the server saved a purchase and prepared
 * a checkout using the same account/key that will verify it. */
async function beginServerPurchase(
  coins: number,
  accessToken: string
): Promise<StartCheckout> {
  try {
    const response = await fetch(`${apiBase()}/api/paystack/initialize`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      /* The price list is the server's (profile country); the client only
         declares its distribution channel for the store-policy gate. */
      body: JSON.stringify({ coins, hosted: true, distribution: "direct" }),
      signal: AbortSignal.timeout(20_000),
    });
    const payload = (await response.json().catch(() => null)) as
      | { reference?: unknown; amountKobo?: unknown; region?: unknown; authorizationUrl?: unknown; error?: unknown }
      | null;
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: typeof payload?.error === "string" ? payload.error : null,
      };
    }
    if (
      !payload ||
      typeof payload.reference !== "string" ||
      !/^[a-zA-Z0-9_-]{1,200}$/.test(payload.reference) ||
      typeof payload.amountKobo !== "number" ||
      !Number.isSafeInteger(payload.amountKobo) ||
      payload.amountKobo <= 0 ||
      typeof payload.authorizationUrl !== "string"
    ) {
      return { ok: false, status: 502, error: null };
    }
    const checkout = new URL(payload.authorizationUrl as string);
    if (checkout.protocol !== "https:" || checkout.hostname !== "checkout.paystack.com" || checkout.username || checkout.password) {
      return { ok: false, status: 502, error: null };
    }
    return {
      ok: true,
      authorizationUrl: checkout.href,
      reference: payload.reference,
      amountKobo: payload.amountKobo,
      region: payload.region === "usd_via_ngn" ? "usd_via_ngn" : "ngn",
    };
  } catch {
    /* The request never completed: no purchase was recorded server-side, and
       nothing was charged. */
    return { ok: false, status: 0, error: null };
  }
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
      signal: AbortSignal.timeout(20_000),
    });

    const json = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      pending?: boolean;
      balance?: number;
      coins?: number;
      error?: string;
    };

    return paymentVerification(res.status, json);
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
export function useCoinPurchase(userId?: string | null) {
  const [busyCoins, setBusyCoins] = useState<number | null>(null);
  const inFlight = useRef(false);
  const latestReference = useRef<string | null>(null);
  const mounted = useRef(true);
  const account = useRef(userId); account.current = userId;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [recoveredPayment, setRecoveredPayment] = useState<{ userId: string; balance: number; coins: number } | null>(null);

  useEffect(() => {
    setRecoveredPayment(null);
    if (!userId) return;
    let active = true;
    let checking = false;
    let lastCheck = 0;
    let cursor = 0;
    const terminalReferences = new Set<string>();
    const reconcile = async (force = false) => {
      if (!active || checking || inFlight.current || !isOnline() || AppState.currentState !== "active"
        || (!force && Date.now() - lastCheck < 30_000)) return;
      if (force) { terminalReferences.clear(); cursor = 0; }
      checking = true;
      lastCheck = Date.now();
      try {
        const { data: { session } } = await authRequest("getSession", () => supabase.auth.getSession());
        if (!active || session?.user.id !== userId) return;
        // Bound each pass below the server's verification rate limit. Remaining
        // references stay durable for the next pass, including after restart.
        // A paid reference may have been lost by an older app's 400-response
        // handling, or created on another device. Read only this user's rows.
        const { data: purchases } = await supabase.from("coin_purchases")
          .select("reference,coins").eq("user_id", userId).neq("status", "credited")
          .gte("created_at", new Date(Date.now() - 7 * 86400000).toISOString())
          .order("created_at", { ascending: false }).limit(20);
        if (!active) return;
        for (const row of purchases ?? []) {
          if (typeof row.reference === "string" && !terminalReferences.has(row.reference) && Number.isSafeInteger(Number(row.coins)) && Number(row.coins) > 0)
            await rememberCoinPayment(userId, { reference: row.reference, coins: Number(row.coins) });
        }
        const saved = await pendingCoinPayments(userId);
        const payments = latestReference.current
          ? [...saved.filter(item => item.reference === latestReference.current), ...saved.filter(item => item.reference !== latestReference.current)]
          : saved;
        const pending = [...payments.slice(cursor), ...payments.slice(0, cursor)].slice(0, 3);
        cursor = payments.length ? (cursor + pending.length) % payments.length : 0;
        for (const item of pending) {
          if (!active || inFlight.current) break;
          const outcome = await verifyReference(item.reference, session.access_token);
          if (outcome.kind === "rejected" && outcome.terminal === true) terminalReferences.add(item.reference);
          if (outcome.kind === "credited" || (outcome.kind === "rejected" && outcome.terminal === true)) {
            await forgetCoinPayment(userId, item.reference);
          }
          if (active && outcome.kind === "credited") setRecoveredPayment({ userId, ...outcome });
        }
      } catch { /* Storage/session/network interruptions remain retryable. */ }
      finally { checking = false; }
    };
    void reconcile();
    /* The foreground refresh and reconnect hook stay; the repeating timer is now
       foreground-gated so a backgrounded app stops polling payment state. */
    const appState = AppState.addEventListener("change", state => { if (state === "active") void reconcile(true); });
    const network = onReconnect(() => void reconcile());
    const disarm = armForegroundInterval(() => reconcile(), 60_000);
    return () => { active = false; disarm(); appState.remove(); network(); };
  }, [userId]);

  const purchase = useCallback(
    async (coins: number, pricing: { country: CountryInfo; rates: Record<string, number> | null }): Promise<PurchaseOutcome> => {

      if (!coinPurchasesAllowed()) {
        return { kind: "rejected", error: COIN_PURCHASE_UNAVAILABLE_MESSAGE };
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

      // Synchronous guard covers two presses before React can disable the UI.
      if (inFlight.current) return { kind: "rejected", error: "A payment is already open." };
      inFlight.current = true;
      setBusyCoins(coins);
      try {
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
        if (userId && session.user.id !== userId) {
          return { kind: "rejected", error: "Your signed-in account changed. Reopen the wallet to continue." };
        }

        void pricing; // display pricing only; the server prices the charge
        const started = await beginServerPurchase(coins, session.access_token);
        if (!started.ok) return { kind: "rejected", error: describeStartFailure(started) };
        if (!mounted.current) return { kind: "pending" };
        const latest = await authRequest("getSession", () => supabase.auth.getSession());
        if (latest.data.session?.user.id !== session.user.id || (account.current && account.current !== session.user.id))
          return { kind: "rejected", error: "Your signed-in account changed. Reopen the wallet to continue." };
        await rememberCoinPayment(session.user.id, { reference: started.reference, coins });
        latestReference.current = started.reference;
        if (!mounted.current) return { kind: "pending" };
        // The system HTTPS browser supports Paystack's clipboard and bank-app
        // hand-offs. Its UI/callback is never evidence that coins were credited.
        await Linking.openURL(started.authorizationUrl);
        return { kind: "pending" };

      } catch {
        return { kind: "network", error: "Couldn't prepare your payment. Please try again." };
      } finally {
        inFlight.current = false; if (mounted.current) setBusyCoins(null);
      }
    },
    [userId]
  );

  // Paystack credentials and readiness are checked before a hosted URL is returned.
  const purchasesAllowed = coinPurchasesAllowed();
  const ready = Boolean(apiBase()) && purchasesAllowed;

  return {
    purchase,
    busyCoins,
    recoveredPayment: recoveredPayment?.userId === userId ? recoveredPayment : null,
    ready,
    purchasesAllowed,
    unavailableReason: !purchasesAllowed
      ? COIN_PURCHASE_UNAVAILABLE_MESSAGE
      : ready ? null : PAYMENTS_UNAVAILABLE,
  };
}

/** A sentence for each outcome, so every screen says the same things. */
export function describeOutcome(outcome: PurchaseOutcome, coins: number): { message: string; tone: "success" | "info" | "error" } {
  switch (outcome.kind) {
    case "credited":
      return { message: `🎉 ${outcome.coins || coins} Whisper Coins added to your wallet!`, tone: "success" };
    case "pending":
      return {
        message: "Once Paystack confirms your payment, your coins will be added automatically.",
        tone: "info",
      };
    case "cancelled":
      return { message: "Payment window closed. Any completed payment will still be confirmed.", tone: "info" };
    case "network":
      return { message: "We couldn't confirm your payment yet — we'll keep checking.", tone: "info" };
    default:
      return { message: outcome.error, tone: "error" };
  }
}
