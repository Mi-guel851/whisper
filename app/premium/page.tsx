"use client";

import "./coins.css";
import { copyText } from "@/lib/clipboard";
import Script from "next/script";
import { motion, useMotionValue, useTransform, animate } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Landmark, Gem, Sparkles, Loader2, ShieldCheck, Gift, ChevronRight, ChevronLeft, Receipt, Copy, Send, Link2, Flame } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { COIN_PACKAGES, CoinPackage } from "@/lib/coins";
import { isAdminEmail } from "@/lib/admin/emails";
import { CountryInfo, convertForDisplay, formatLocalAmount, getCountryInfo } from "@/lib/currency";
import {
  CoinTransaction,
  TransferReceipt,
  WalletReceipt,
  isTransferTransaction,
  receiptFromTransaction,
} from "@/lib/wallet";
import BottomNavigation from "@/components/BottomNavigation";
import GlassPanel from "@/components/GlassPanel";
import { useToast } from "@/components/ToastProvider";
import { MASKED_EMAIL } from "@/lib/paystack/shared";
import TransferCoinsModal from "@/components/wallet/TransferCoinsModal";
import WalletReceiptModal from "@/components/wallet/WalletReceiptModal";
import TransactionHistory, {
  HISTORY_PAGE_SIZE,
} from "@/components/wallet/TransactionHistory";
import BubbleStylePicker from "@/components/wallet/BubbleStylePicker";

type PaystackSetupOptions = {
  key: string | undefined;
  email: string;
  amount: number;
  currency: "NGN";
  metadata: { coins: number; region: "ngn" | "usd_via_ngn"; user_id: string };
  ref: string;
  callback: (response: { reference: string }) => void;
  onClose: () => void;
};

declare global {
  interface Window {
    PaystackPop?: {
      setup: (options: PaystackSetupOptions) => { openIframe: () => void };
    };
  }
}


/* Accounts allowed to grant coins. This list only decides whether the "Grant
   Coins" shortcut is even visible on the wallet page, so it is not a security
   boundary, just a convenience + access control for the UI — the grant itself
   checks the account and the admin PIN server-side on every request.

   It is the same list the admin panel enforces, imported rather than copied:
   see lib/admin/emails.ts. The server side is the boundary; this is the door
   that matches it. */

const TX_COLUMNS = "id,amount,description,transaction_type,created_at,reference";
/* Rows fetched per round trip. Larger than the 4 shown initially so the first
   "Show more" is instant — the second page is already in memory. */
const FETCH_SIZE = 20;

/* ---------------------------------------------------------------------------
 * Pending payments
 *
 * A payment that left this browser through the Paystack iframe is only as
 * settled as the verify round trip that follows it. If the app closes right
 * after the success screen, the network blips at that moment, or a bank
 * transfer is still settling, that round trip can be lost — and the user
 * paid without the coins moving. (The server-side webhook credits the same
 * transaction without this tab; this reconciliation is the second, honest
 * belt for deployments before the webhook is wired up, and the fast path
 * the user actually sees.)
 *
 * The pending entry is a reference + package, written the moment the
 * charge opens and cleared only when the credit is confirmed (verify is
 * idempotent — credit_verified_payment's reference guard makes every retry
 * a no-op after the first, so retrying a settled payment is free).
 * ------------------------------------------------------------------------- */
const PENDING_PAYMENT_KEY = "whisper:pending-payment";
/* A reference stays redeemable at the gateway far longer than this; a day is
   plenty for a transfer to settle and for the user to come back. */
const PENDING_PAYMENT_TTL_MS = 24 * 60 * 60 * 1000;

type PendingPayment = { reference: string; coins: number; at: number };

function stashPendingPayment(reference: string, coins: number) {
  try {
    const pending: PendingPayment = { reference, coins, at: Date.now() };
    sessionStorage.setItem(PENDING_PAYMENT_KEY, JSON.stringify(pending));
  } catch {
    /* Private mode: the callback path below still covers the live case. */
  }
}

function loadPendingPayment(): PendingPayment | null {
  try {
    const raw = sessionStorage.getItem(PENDING_PAYMENT_KEY);
    if (!raw) return null;
    const pending = JSON.parse(raw) as PendingPayment;
    if (!pending?.reference || typeof pending.at !== "number" || !Number.isFinite(pending.coins)) return null;
    if (Date.now() - pending.at > PENDING_PAYMENT_TTL_MS) {
      sessionStorage.removeItem(PENDING_PAYMENT_KEY);
      return null;
    }
    return pending;
  } catch {
    return null;
  }
}

export type VerifyOutcome =
  | { kind: "credited"; balance: number; coins: number }
  /** The gateway has not confirmed it yet (bank transfer, USSD). */
  | { kind: "pending" }
  /** Settled, but the rules do not match — retrying will not change the verdict. */
  | { kind: "rejected"; error: string }
  /** The round trip itself failed; the payment may well be fine. */
  | { kind: "network" };

/** One verify round trip, shared by the Paystack callback and the
    pending-payment reconciliation, so they cannot drift apart. */
async function verifyReference(accessToken: string, reference: string): Promise<VerifyOutcome> {
  try {
    const verifyRes = await fetch("/api/paystack/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ reference }),
    });
    const result = await verifyRes.json();
    if (verifyRes.ok) {
      return { kind: "credited", balance: result.balance || 0, coins: result.coins ?? 0 };
    }
    if (verifyRes.status === 202 || result.pending) return { kind: "pending" };
    return { kind: "rejected", error: result.error || "Verification failed." };
  } catch {
    return { kind: "network" };
  }
}

function AnimatedBalance({ value }: { value: number }) {
  const count = useMotionValue(value);
  const rounded = useTransform(count, (latest) => Math.round(latest).toLocaleString());

  useEffect(() => {
    const controls = animate(count, value, { duration: 0.8, ease: "easeOut" });
    return controls.stop;
  }, [count, value]);

  return <motion.span>{rounded}</motion.span>;
}

export default function PremiumPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const [userId, setUserId] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [balance, setBalance] = useState(0);
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [transactions, setTransactions] = useState<CoinTransaction[]>([]);
  const [visibleCount, setVisibleCount] = useState(HISTORY_PAGE_SIZE);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (copyTimer.current) clearTimeout(copyTimer.current); }, []);
  const copyAddress = async () => {
    if (!walletAddress) return;
    if (!await copyText(walletAddress)) { showToast("Could not copy your address. Please try again."); return; }
    setCopied(true);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), 2000);
  };

  const [transferOpen, setTransferOpen] = useState(false);
  const [receipt, setReceipt] = useState<WalletReceipt | null>(null);
  /* Which row is waiting on `get_transfer_receipt`. Only the transfer path can
     be slow — every other receipt is built from a row already in memory and
     opens in the same frame as the tap — but without this a tapped transfer row
     gave no feedback at all while the round trip was in flight. */
  const [receiptLoadingId, setReceiptLoadingId] = useState<string | null>(null);

  const [countryCode, setCountryCode] = useState<string | null>(null);
  const [rates, setRates] = useState<Record<string, number> | null>(null);
  const [ratesLoading, setRatesLoading] = useState(true);

  const country: CountryInfo = getCountryInfo(countryCode);

  /**
   * Reads one page of history.
   *
   * Ordered by `created_at desc, id desc` — the secondary key matters: two rows
   * written in the same transaction (both halves of a transfer, when a user
   * sends to themselves in testing, or a purchase and its refund) share a
   * timestamp, and without a tiebreaker Postgres is free to order them
   * differently between requests, which would let a row appear on two pages.
   */
  const fetchTransactions = useCallback(async (uid: string, offset: number) => {
    const { data, error } = await supabase
      .from("coin_transactions")
      .select(TX_COLUMNS)
      .eq("user_id", uid)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + FETCH_SIZE - 1);

    if (error) throw error;
    return (data ?? []) as CoinTransaction[];
  }, []);

  const refresh = useCallback(
    async (uid: string) => {
      await supabase.rpc("ensure_coin_wallet", { target_user: uid });

      const [walletResult, txRows] = await Promise.all([
        supabase
          .from("coins")
          .select("balance,wallet_address")
          .eq("user_id", uid)
          .maybeSingle(),
        fetchTransactions(uid, 0),
      ]);

      setBalance(walletResult.data?.balance ?? 0);
      setWalletAddress(walletResult.data?.wallet_address ?? null);
      setTransactions(txRows);
      setHasMore(txRows.length === FETCH_SIZE);
    },
    [fetchTransactions]
  );

  useEffect(() => {
    async function init() {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        router.push("/login");
        return;
      }
      setUserId(session.user.id);

      // Admin grant shortcut is only surfaced to the two allowed accounts.
      setIsAdmin(isAdminEmail(session.user.email, "client"));

      // Pricing is based on the country the user already gave us at signup
      // (profiles.country_code) — no IP guessing, no picker.
      const { data: profile } = await supabase
        .from("profiles")
        .select("country_code")
        .eq("id", session.user.id)
        .maybeSingle();
      setCountryCode(profile?.country_code || null);

      try {
        await refresh(session.user.id);
      } catch {
        showToast("Couldn't load your wallet.", { variant: "error" });
      }
      setLoading(false);
    }
    init();
  }, [router, refresh, showToast]);

  /* Coins can arrive while the page is open — someone transfers to this wallet,
     or a purchase settles on another device. Both write to `coins`, so one
     subscription covers every path. */
  useEffect(() => {
    if (!userId) return;

    const channel = supabase
      .channel(`wallet:${userId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "coins",
          filter: `user_id=eq.${userId}`,
        },
        () => {
          refresh(userId).catch(() => {
            // A dropped refresh isn't worth a toast; the next one recovers.
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, refresh]);

  // Live FX rates so the local-currency price shown is accurate. Falls back
  // to the hardcoded table in lib/currency.ts if the provider is unreachable.
  useEffect(() => {
    async function loadRates() {
      try {
        const ratesRes = await fetch("/api/currency/rates");
        const ratesData = await ratesRes.json();
        if (ratesData?.rates) setRates(ratesData.rates);
      } catch {
        // convertForDisplay falls back internally when rates is null
      } finally {
        setRatesLoading(false);
      }
    }
    loadRates();
  }, []);

  /**
   * Reveals the next batch, fetching another page only when the local buffer
   * would run dry. New rows are merged by id, so a transfer that landed via
   * realtime between pages can't be inserted twice.
   */
  const handleShowMore = useCallback(async () => {
    const next = visibleCount + HISTORY_PAGE_SIZE;

    if (next <= transactions.length || !hasMore) {
      setVisibleCount(Math.min(next, transactions.length));
      return;
    }

    setLoadingMore(true);
    try {
      const page = await fetchTransactions(userId, transactions.length);
      setTransactions((current) => {
        const seen = new Set(current.map((tx) => tx.id));
        return [...current, ...page.filter((tx) => !seen.has(tx.id))];
      });
      setHasMore(page.length === FETCH_SIZE);
      setVisibleCount(next);
    } catch {
      showToast("Couldn't load more transactions.", { variant: "error" });
    } finally {
      setLoadingMore(false);
    }
  }, [visibleCount, transactions.length, hasMore, userId, fetchTransactions, showToast]);

  const handleShowLess = useCallback(() => {
    setVisibleCount(HISTORY_PAGE_SIZE);
  }, []);

  /**
   * Opens the receipt for any history row.
   *
   * Two paths, and which one a row takes is not a style choice:
   *
   *   - A **transfer** has a counterparty, a fee and a server-issued reference,
   *     and the two masked wallet addresses on it are only ever produced by the
   *     database. `get_transfer_receipt` is the sole source for those, so a
   *     transfer costs one round trip.
   *   - **Everything else** — a purchase, a spend, a refund, a streak reward, an
   *     admin grant — is a settled single-sided fact whose ledger row already
   *     holds every field the receipt shows. Building it locally opens the modal
   *     in the same frame as the tap, and inventing a server call for it would
   *     add latency to fetch data we are already holding.
   *
   * The guard on `receiptLoadingId` makes a second tap on an in-flight row a
   * no-op rather than a duplicate request.
   */
  const handleOpenReceipt = useCallback(
    async (tx: CoinTransaction) => {
      if (!isTransferTransaction(tx)) {
        setReceipt(receiptFromTransaction(tx));
        return;
      }

      if (receiptLoadingId) return;
      setReceiptLoadingId(tx.id);
      try {
        const { data, error } = await supabase.rpc("get_transfer_receipt", {
          transfer_reference: tx.reference,
        });
        if (error || !data) {
          showToast("Couldn't open that receipt.", { variant: "error" });
          return;
        }
        setReceipt(data as WalletReceipt);
      } finally {
        setReceiptLoadingId(null);
      }
    },
    [receiptLoadingId, showToast]
  );

  /**
   * Hands the transfer to the database and shows whatever receipt comes back.
   *
   * Every rule — address validity, self-transfer, amount, sufficient balance —
   * is enforced inside `transfer_whisper_coins`, which settles both balances in
   * one transaction under row locks. The client-side checks in the modal only
   * save a round trip; they are not what makes this safe.
   */
  const handleTransfer = useCallback(
    async ({
      address,
      amount,
      idempotencyKey,
    }: {
      address: string;
      amount: number;
      idempotencyKey: string;
    }) => {
      try {
        const { data, error } = await supabase.rpc("transfer_whisper_coins", {
          recipient_address: address,
          coin_amount: amount,
          idempotency_key: idempotencyKey,
        });

        if (error) {
          // A thrown exception means nothing was committed — no coins moved.
          setTransferOpen(false);
          setReceipt({
            status: "failed",
            reference: "—",
            amount,
            fee: 0,
            sender_address: null,
            recipient_address: null,
            created_at: new Date().toISOString(),
            failure_reason:
              "We couldn't reach the wallet service. No coins have left your balance.",
          });
          return;
        }

        const result = data as TransferReceipt;
        setTransferOpen(false);
        setReceipt(result);

        if (result.status === "completed") {
          if (typeof result.balance === "number") setBalance(result.balance);
          navigator.vibrate?.(18);
        }

        // Pull the new ledger rows in either case; a failed attempt leaves the
        // balance alone but the refresh keeps history authoritative.
        setVisibleCount(HISTORY_PAGE_SIZE);
        await refresh(userId).catch(() => {});
      } catch {
        setTransferOpen(false);
        setReceipt({
          status: "failed",
          reference: "—",
          amount,
          fee: 0,
          sender_address: null,
          recipient_address: null,
          created_at: new Date().toISOString(),
          failure_reason:
            "Something went wrong. No coins have left your balance.",
        });
      }
    },
    [userId, refresh]
  );

  function localPriceFor(pkg: CoinPackage) {
    const baseAmount = country.ngnRegion ? pkg.ngnAmount : pkg.usdAmount;
    const baseCurrency = country.ngnRegion ? "NGN" : "USD";
    if (country.currency === baseCurrency) {
      return formatLocalAmount(baseAmount, country.symbol);
    }
    const effectiveRates = rates ?? {};
    const converted = convertForDisplay(baseAmount, baseCurrency, country.currency, effectiveRates);
    return formatLocalAmount(converted, country.symbol);
  }

  async function buyCoins(pkg: CoinPackage, eventTimeStamp: number) {
    if (!userId) return;
    await payWithPaystack(pkg, `whisper_${userId}_${pkg.coins}_${Math.round(eventTimeStamp)}`);
  }

  async function payWithPaystack(pkg: CoinPackage, reference: string) {
    const { data: { session } } = await supabase.auth.getSession();

    if (!session?.user.email) {
      showToast("You need to be logged in with an email to purchase.");
      return;
    }

    if (!window.PaystackPop) {
      showToast("Payment system still loading, try again in a second.");
      return;
    }

    // This Paystack account only has the NGN channel active (USD requires a
    // separate international-payments approval from Paystack), so every
    // charge goes out in NGN — Paystack still accepts international
    // Visa/Mastercard for NGN charges, the buyer's card network converts.
    // Foreign buyers' $ price is converted to NGN at the live rate so they
    // still pay the equivalent of $1/$3/$5/$10.
    const region: "ngn" | "usd_via_ngn" = country.ngnRegion ? "ngn" : "usd_via_ngn";
    const ngnPerUsd = rates?.NGN ?? 1550;
    const chargeAmountKobo = country.ngnRegion
      ? pkg.ngnAmount * 100
      : Math.round(pkg.usdAmount * ngnPerUsd * 100);

    setBusy(`buy-${pkg.coins}`);

    /* The charge is about to leave this browser; remember it so a lost
       confirm (closed app, network blip, transfer still settling) is
       reconciled on the next visit instead of paid-for coins that never
       show up. */
    stashPendingPayment(reference, pkg.coins);

    const handler = window.PaystackPop.setup({
      key: process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY,
      email: MASKED_EMAIL,
      amount: chargeAmountKobo,
      currency: "NGN",
      metadata: { coins: pkg.coins, region, user_id: session.user.id },
      ref: reference,
      callback: (response: { reference: string }) => {
        (async () => {
          try {
            const outcome = await verifyReference(session.access_token, response.reference);
            if (outcome.kind === "credited") {
              try { sessionStorage.removeItem(PENDING_PAYMENT_KEY); } catch {}
              setBalance(outcome.balance);
              showToast(`${outcome.coins || pkg.coins} Whisper Coins added to your wallet!`);
              setVisibleCount(HISTORY_PAGE_SIZE);
              await refresh(userId);
            } else if (outcome.kind === "pending") {
              /* Keep the pending entry: the reconciliation re-checks on the
                 next visit/resume, and the webhook credits it the moment
                 the gateway confirms — coins are not lost either way. */
              showToast("Your payment is being confirmed — coins will be added automatically.");
            } else if (outcome.kind === "rejected") {
              try { sessionStorage.removeItem(PENDING_PAYMENT_KEY); } catch {}
              showToast(outcome.error);
            } else {
              /* Keep the pending entry; reconciliation retries it. */
              showToast("We couldn't confirm your payment yet — we'll keep checking.");
            }
          } finally {
            setBusy(null);
          }
        })();
      },
      onClose: () => {
        setBusy(null);
      },
    });

    handler.openIframe();
  }

  /* ------------------------------------------------------------------
   * Pending-payment reconciliation
   *
   * A payment that left this browser but whose confirm round trip did not
   * land — the tab closed right after the Paystack success screen, the app
   * was backgrounded mid-verify, a transfer was still settling — gets its
   * reference re-verified here: on mount, on window focus, and on app
   * resume. Re-verification is a no-op once the credit has happened
   * (credit_verified_payment's reference guard), so running it often costs
   * one gateway check and nothing else. `rejected` is final (the server
   * told us why — retrying cannot change it); `pending` and `network` keep
   * the entry for the next pass.
   * ------------------------------------------------------------------ */
  const reconcileInFlight = useRef(false);
  useEffect(() => {
    if (!userId) return;
    let active = true;

    const reconcile = async () => {
      if (reconcileInFlight.current) return;
      const pending = loadPendingPayment();
      if (!pending) return;
      const { data: { session } } = await supabase.auth.getSession();
      if (!active || !session) return;
      reconcileInFlight.current = true;
      try {
        const outcome = await verifyReference(session.access_token, pending.reference);
        if (!active) return;
        if (outcome.kind === "credited") {
          try { sessionStorage.removeItem(PENDING_PAYMENT_KEY); } catch {}
          setBalance(outcome.balance);
          showToast(`${outcome.coins || pending.coins} Whisper Coins added to your wallet!`);
          setVisibleCount(HISTORY_PAGE_SIZE);
          await refresh(userId);
        } else if (outcome.kind === "rejected") {
          try { sessionStorage.removeItem(PENDING_PAYMENT_KEY); } catch {}
          showToast(outcome.error);
        }
        /* pending / network: keep the entry, try again on the next visit. */
      } finally {
        reconcileInFlight.current = false;
      }
    };

    void reconcile();
    const onFocus = () => void reconcile();
    window.addEventListener("focus", onFocus);

    /* The Android app resumes without a window focus: the same pass, from
       the native lifecycle. */
    let removeResume: (() => void) | null = null;
    void import("@capacitor/app")
      .then(({ App }) => {
        if (!active) return;
        App.addListener("resume", () => void reconcile()).then((listener) => {
          if (active) removeResume = () => void listener.remove();
        });
      })
      .catch(() => {});

    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
      removeResume?.();
    };
  }, [userId, refresh, showToast]);

  if (loading) {
    return <main className="min-h-screen theme-bg-gradient flex items-center justify-center text-white"><Loader2 className="animate-spin text-purple-400" /></main>;
  }

  return (
    <main className="coins-page relative min-h-screen w-full overflow-x-clip pb-32">
      {/* The one route that calls `window.PaystackPop`, so the one route that
          loads it. `lazyOnload` keeps it off the critical path — the SDK is only
          needed once the user picks a package, which is several taps away, and
          `buyCoins` already guards on `!window.PaystackPop` with a toast. */}
      <Script src="https://js.paystack.co/v1/inline.js" strategy="lazyOnload" />

      <div className="coins-shell">
        <header className="coins-header">
          <button className="coins-icon-button" aria-label="Go back" onClick={() => router.back()}><ChevronLeft size={20} /></button>
          <h1>Whisper Coins</h1>
          <button className="coins-icon-button" aria-label="View wallet history" onClick={() => document.getElementById("wallet-history")?.scrollIntoView({ behavior: "smooth" })}><Receipt size={20} /></button>
        </header>
        {/* Desktop: hero + address form the left column of `.coins-top` and the
            admin grant card sits beside them, so the wallet stretches across a
            laptop instead of staying a phone column. The wrapper is inert on
            phones — the grid only opens at ≥48rem in coins.css. */}
        <div className={`coins-top${isAdmin ? " coins-top--with-grant" : ""}`}>
        <div className="coins-top-main">
        <section className="coins-hero" aria-label="Premium wallet">
          <p className="coins-eyebrow"><Sparkles size={12} /> Premium Wallet</p>
          <div className="coins-balance-row">
            <div className="coins-balance-copy"><p className="coins-balance-label">Current balance</p><div className="coins-balance"><AnimatedBalance value={balance} /></div><p className="coins-balance-unit">Whisper Coins</p></div>
            <span className="coins-gold coins-gold-hero"><Landmark /></span>
          </div>
          <div className="coins-actions">
            <button className="coins-copy-action" disabled={!walletAddress} onClick={() => void copyAddress()}><Copy size={15} />{copied ? "Copied" : "Copy Address"}</button>
            <button className="coins-gradient" disabled={!walletAddress} onClick={() => setTransferOpen(true)}><Send size={15} />Transfer</button>
          </div>
        </section>
        <section className="coins-address" aria-label="Wallet address">
          <span className="coins-link"><Link2 size={23} /></span>
          <div className="coins-address-copy"><p>Wallet Address</p><strong title={walletAddress ?? undefined}>{walletAddress?.replaceAll("-", " · ") ?? "Loading address…"}</strong></div>
          <button disabled={!walletAddress} onClick={() => void copyAddress()} aria-label="Copy wallet address" aria-live="polite">{copied ? "Copied" : "Copy"}</button>
        </section>
        </div>

        {/* Admin-only shortcut to grant coins. Hidden from everyone else. */}
        {isAdmin && (
          <motion.section
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="coins-grant"
          >
            <Link href="/admin/grant-coins" className="block">
              <GlassPanel strong interactive className="flex items-center gap-4 overflow-hidden rounded-3xl p-5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500 text-black shadow-lg shadow-amber-500/20">
                  <Gift size={22} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-sm font-black text-white">
                    Grant Coins
                    <ShieldCheck size={14} className="text-amber-300" />
                  </p>
                  <p className="mt-0.5 text-xs text-gray-400">
                    Admin only — credit Whisper Coins to any user by username.
                  </p>
                </div>
                <ChevronRight size={20} className="shrink-0 text-gray-500" />
              </GlassPanel>
            </Link>
          </motion.section>
        )}
        </div>

        <section className="coins-buy">
          <div className="coins-section-heading"><h2><Gem size={20} /> Buy Coins</h2><span>Via Paystack</span></div>
          <div className="coins-packages">
            {COIN_PACKAGES.map((pkg) => (
              <div key={pkg.coins} className={`coins-package ${pkg.popular ? "is-popular" : ""}`}>
                {pkg.popular && <span className="coins-popular"><Flame size={11} /> Popular</span>}
                <span className="coins-gold"><Landmark size={24} /></span>
                <p className="coins-package-amount">{pkg.coins.toLocaleString()}</p>
                <p className="coins-package-unit">Coins</p>
                <p className="coins-price">{ratesLoading ? <Loader2 size={16} className="mx-auto animate-spin" /> : localPriceFor(pkg)}</p>
                <button onClick={(event) => buyCoins(pkg, event.timeStamp)} disabled={busy !== null || ratesLoading} className="coins-gradient coins-buy-button" aria-label={`Buy ${pkg.coins} Whisper Coins`}>{busy === `buy-${pkg.coins}` ? "Processing…" : "Buy"}</button>
              </div>
            ))}
          </div>
          <p className="coins-charge-note">Charged securely via Paystack — your card network converts automatically.</p>
        </section>

        {/* Where coins are spent, next to where they are bought. The picker's
            prices are the server's; this page's balance is only the display. */}
        <BubbleStylePicker
          userId={userId || null}
          balance={balance}
          onBalanceChange={setBalance}
          onToast={showToast}
        />
        <div id="wallet-history" className="coins-history">
          <TransactionHistory
            transactions={transactions}
            visibleCount={visibleCount}
            loadingMore={loadingMore}
            hasMore={hasMore}
            onShowMore={handleShowMore}
            onShowLess={handleShowLess}
            onOpenReceipt={handleOpenReceipt}
            receiptLoadingId={receiptLoadingId}
          />
        </div>
      </div>

      <TransferCoinsModal
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        balance={balance}
        ownAddress={walletAddress}
        onSubmit={handleTransfer}
      />

      {/* `onRetry` can only ever surface on a failed *transfer*: the modal renders
          it behind `!success`, and a ledger-built receipt is always completed
          because the row exists only once the balance moved. */}
      <WalletReceiptModal
        receipt={receipt}
        onClose={() => setReceipt(null)}
        onRetry={() => {
          setReceipt(null);
          setTransferOpen(true);
        }}
      />

      <BottomNavigation />
    </main>
  );
}
