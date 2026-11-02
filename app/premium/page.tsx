"use client";

import "./coins.css";
import { copyText } from "@/lib/clipboard";
import Script from "next/script";
import { motion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Loader2, ShieldCheck, Gift, ChevronRight, ChevronLeft, Copy, Send, Link2, BadgeCheck, Camera, Check, Globe, History, Lock, MessageSquare, Mic, MoreHorizontal, ReceiptText, RefreshCw, SendHorizontal, ShoppingBag, Wallet } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { COIN_UNIT, FEED_PHOTO_POST_COST, FEED_POST_COST, FREE_MESSAGE_COUNT, HINT_UNLOCK_COST, MAX_COIN_PURCHASE, MIN_COIN_PURCHASE, NGN_PER_100_COINS, SEND_IMAGE_COST, SEND_VOICE_COST, UNLOCK_CHAT_COST, USD_PER_100_COINS, chargeKoboForCoins, isPurchasableCoinAmount, parseCoinAmountInput } from "@/lib/coins";
import { VERIFICATION_COST, VERIFICATION_PERIOD, fetchMyVerificationStatus, formatVerifiedUntil, isLiveExpiry, type VerificationStatus } from "@/lib/verification";
import CoinPill from "@/components/wallet/CoinPill";
import VerificationModal from "@/components/verification/VerificationModal";
import { isAdminEmail } from "@/lib/admin/emails";
import { CountryInfo, formatLocalAmount, getCountryInfo, localPriceForCoins } from "@/lib/currency";
import {
  CoinTransaction,
  HISTORY_FILTERS,
  TransferReceipt,
  WalletReceipt,
  isTransferTransaction,
  maskWalletAddress,
  receiptFromTransaction,
  type HistoryFilter,
} from "@/lib/wallet";
import Modal from "@/components/Modal";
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

/* The store's ledger vocabulary is `lib/wallet.ts`'s — imported at the top of this
   file, not restated here. A second declaration of a type two files must agree on
   is how a tab ends up filtering rows the other file's arrow paints the wrong
   colour, and it is also the one class of bug the deploy type-check exists to
   catch. */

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

  /* THE CUSTOM COIN AMOUNT. There are no packages any more: the buyer types a
     whole quantity into the Enter Coin Amount field and the price is derived
     from the central rate (lib/coins.ts). `coinAmountInput` is the raw field
     text; `coinAmount` is the parsed integer or null while the field holds
     nothing invalid-but-unparsable; validity is `isPurchasableCoinAmount`. */
  const [coinAmountInput, setCoinAmountInput] = useState("");
  /* Which of the four ledger filters is on. `all` is the store's default; the
     other three partition on `transaction_type` using the same buckets
     `isTransferTransaction` and `transactionTypeLabel` recognise, so a filter
     never has to guess what an unknown type means. */
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [moreOpen, setMoreOpen] = useState(false);
  const [verificationOpen, setVerificationOpen] = useState(false);
  const [verification, setVerification] = useState<VerificationStatus | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  /* The "changed just now" chip. A wallet in the reference designs shows a
     percentage; Whisper Coins have no price history to derive one from (the rate
     is fixed at NGN_PER_100_COINS / USD_PER_100_COINS), so the honest version is
     the amount this session actually moved, shown for a few seconds. */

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

  /* ------------------------------------------------------------------
   * CUSTOM COIN AMOUNT — derived, never restated.
   *
   * Everything the buy card shows comes out of the central constants in
   * lib/coins.ts: the parsed quantity (`parseCoinAmountInput`), its validity
   * (`isPurchasableCoinAmount`), the Paystack charge in kobo
   * (`chargeKoboForCoins`) and the local-currency display total
   * (`localPriceForCoins`). The server recomputes the charge from the same
   * constants when it verifies the payment, so what the buyer sees is what
   * the gateway is asked for is what the ledger credits.
   * ------------------------------------------------------------------ */
  const coinAmount = parseCoinAmountInput(coinAmountInput);
  const coinAmountValid = isPurchasableCoinAmount(coinAmount);
  const buyRegion: "ngn" | "usd_via_ngn" = country.ngnRegion ? "ngn" : "usd_via_ngn";
  const ngnPerUsd = rates?.NGN ?? 1550;
  const chargeKobo = coinAmountValid ? chargeKoboForCoins(coinAmount, buyRegion, ngnPerUsd) : null;
  const localTotal = coinAmountValid ? localPriceForCoins(coinAmount, country, rates) : null;
  /* The settlement currency is always NGN on this merchant account, so the
     naira charge is shown explicitly — for a buyer whose local currency is
     not NGN that is the "supported settlement currency" line, not a
     pretend-local checkout. */
  const chargeNairaText = chargeKobo === null ? null : formatLocalAmount(chargeKobo / 100, "₦");
  const amountHint = coinAmountInput.trim() === ""
    ? `Minimum ${MIN_COIN_PURCHASE.toLocaleString()} coins.`
    : coinAmount === null
      ? "Enter a whole number of coins."
      : coinAmount < MIN_COIN_PURCHASE
        ? `Minimum purchase is ${MIN_COIN_PURCHASE.toLocaleString()} coins.`
        : coinAmount > MAX_COIN_PURCHASE
          ? `Maximum purchase is ${MAX_COIN_PURCHASE.toLocaleString()} coins.`
          : null;

  /** The rail's scrolls. `scrollIntoView` rather than a router push: the ledger
   *  and the packs are on this page, and the reference wallets keep you in one
   *  scrolling column instead of stacking screens. */
  function scrollToAnchor(id: string) {
    const node = document.getElementById(id);
    if (!node) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    node.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  }

  async function buyCoins(coins: number, eventTimeStamp: number) {
    if (!userId) return;
    await payWithPaystack(coins, `whisper_${userId}_${coins}_${Math.round(eventTimeStamp)}`);
  }

  async function payWithPaystack(coins: number, reference: string) {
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
    // Foreign buyers' $ price is converted to NGN at the live rate.
    // The kobo amount comes from the central rate (chargeKoboForCoins), and
    // the server recomputes the same number when it verifies the charge.
    const chargeAmountKobo = chargeKoboForCoins(coins, buyRegion, ngnPerUsd);

    setBusy(`buy-${coins}`);

    /* The charge is about to leave this browser; remember it so a lost
       confirm (closed app, network blip, transfer still settling) is
       reconciled on the next visit instead of paid-for coins that never
       show up. */
    stashPendingPayment(reference, coins);

    const handler = window.PaystackPop.setup({
      key: process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY,
      email: MASKED_EMAIL,
      amount: chargeAmountKobo,
      currency: "NGN",
      metadata: { coins, region: buyRegion, user_id: session.user.id },
      ref: reference,
      callback: (response: { reference: string }) => {
        (async () => {
          try {
            const outcome = await verifyReference(session.access_token, response.reference);
            if (outcome.kind === "credited") {
              try { sessionStorage.removeItem(PENDING_PAYMENT_KEY); } catch {}
              setBalance(outcome.balance);
              showToast(`${outcome.coins || coins} Whisper Coins added to your wallet!`);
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

  /* The verified badge is already a flow of its own (components/verification/,
     lib/verification.ts) with its own paywall and review queue. What was missing
     is that the wallet — the place coins are actually spent on it — never
     mentioned it. This reads the same status the profile header reads; it does
     not create a second source of truth, and the CTA opens the existing modal
     rather than re-implementing the application. */
  useEffect(() => {
    if (!userId) {
      setVerification(null);
      return;
    }
    let active = true;
    fetchMyVerificationStatus()
      .then((status) => { if (active) setVerification(status); })
      .catch(() => { if (active) setVerification(null); });
    return () => { active = false; };
  }, [userId, balance]);

  /** The Refresh control and the pull-to-refresh on the native ledger call the
   *  same `refresh` the realtime subscription calls, so a manual pull can never
   *  be a different read than a live update. */
  const handleRefresh = useCallback(async () => {
    if (!userId) return;
    setRefreshing(true);
    try {
      await refresh(userId);
    } catch {
      showToast("Couldn't refresh your wallet.", { variant: "error" });
    } finally {
      setRefreshing(false);
    }
  }, [userId, refresh, showToast]);

  const verifiedNow = Boolean(
    verification?.verified && isLiveExpiry(verification.latest?.expires_at)
  );

  /* Every price in the unlock grid, read from lib/coins.ts at render time. This
     page never restates a number: the constants are the contract both clients and
     the database share, and a literal here would be a fifth copy of a price. */
  const unlockRows = [
    {
      id: "free",
      icon: MessageSquare,
      label: `${FREE_MESSAGE_COUNT.toLocaleString()} free messages`,
      note: "per conversation, then it unlocks for good",
      cost: null as number | null,
    },
    { id: "chat", icon: Lock, label: "Unlock a chat", note: "permanent, unlimited length", cost: UNLOCK_CHAT_COST },
    { id: "hint", icon: ReceiptText, label: "Reveal a hint", note: "coarse metadata, not an identity", cost: HINT_UNLOCK_COST },
    { id: "image", icon: Camera, label: "Send a photo", note: "in chat", cost: SEND_IMAGE_COST },
    { id: "voice", icon: Mic, label: "Send a voice note", note: "recorded in chat", cost: SEND_VOICE_COST },
    {
      id: "feed",
      icon: Globe,
      label: "Post photos to the feed",
      note: `text posts are ${FEED_POST_COST === 0 ? "free" : `${FEED_POST_COST} ${COIN_UNIT}`}`,
      cost: FEED_PHOTO_POST_COST,
    },
  ];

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
        {/* THE HEADER CARRIES TWO THINGS: a way back, and the balance.
            No title. "Whisper Coins" used to sit centred between them and was
            the first thing the eye read on a page whose subject is already
            obvious from the pill in the corner — three pieces of text in a
            44px band, none of them load-bearing. The heading is kept for
            screen readers (`sr-only`) so the page structure and the label
            order the wallet test pins both survive; only the pixels go. */}
        <header className="coins-header">
          <button className="coins-icon-button" aria-label="Go back" onClick={() => router.back()}><ChevronLeft size={20} /></button>
          <h1 className="sr-only">Whisper Coins</h1>
          {/* The same header pill the profile page wears
              (components/wallet/CoinPill.tsx) — mark, grouped number, unit — so
              the store and the header can never show two different balances. */}
          <span className="coins-header-actions">
            <CoinPill balance={balance} />

          </span>
        </header>
        {/* Desktop: hero + address form the left column of `.coins-top` and the
            admin grant card sits beside them, so the wallet stretches across a
            laptop instead of staying a phone column. The wrapper is inert on
            phones — the grid only opens at ≥48rem in coins.css. */}
        <div className={`coins-top${isAdmin ? " coins-top--with-grant" : ""}`}>
        <div className="coins-top-main">
        {/* THE HERO IS THE RAIL. There is no headline figure any more: the
            balance lives in the header pill and nowhere else (2026-10-20), so
            the page opens on the four things you came here to do instead of on
            a number repeating what the corner already says. `Premium Wallet`
            stays the section's accessible name — it names the region, not a
            visible row, which is the point. */}
        <section className="coins-hero" aria-label="Premium Wallet">
          {/* THE ACTION RAIL — four equal pills, icon in a small gradient well,
              label below. Buy scrolls to the packs, Send opens the transfer
              sheet, History scrolls to the ledger, More is the overflow so the
              row never grows a fifth item nobody asked for. */}
          <nav className="coins-actions" aria-label="Wallet actions">
            <button type="button" className="coins-action" onClick={() => scrollToAnchor("coin-packages")}>
              <span className="coins-action-well"><ShoppingBag size={17} /></span>
              <span className="coins-action-label">Buy Coins</span>
            </button>
            <button type="button" className="coins-action" onClick={() => setTransferOpen(true)} disabled={!walletAddress}>
              <span className="coins-action-well"><SendHorizontal size={17} /></span>
              <span className="coins-action-label">Send Coins</span>
            </button>
            <button type="button" className="coins-action" onClick={() => scrollToAnchor("wallet-history")}>
              <span className="coins-action-well"><History size={17} /></span>
              <span className="coins-action-label">History</span>
            </button>
            <button type="button" className="coins-action coins-action--quiet" onClick={() => setMoreOpen(true)}>
              <span className="coins-action-well"><MoreHorizontal size={17} /></span>
              <span className="coins-action-label">More</span>
            </button>
          </nav>
        </section>
        {/* ONE LINE, NO CARD — the reference's "0x…3567 ⧉" row. The link mark,
            the truncated address, then the two icon buttons that act on it.
            Copy swaps its glyph rather than growing a "Copied" word, so the row
            can never reflow from the confirmation. */}
        <section className="coins-address" aria-label="Wallet Address">
          <span className="coins-link" aria-hidden="true"><Link2 size={15} /></span>
          <div className="coins-address-copy"><p>Wallet Address</p><strong title={walletAddress ?? undefined}>{walletAddress?.replaceAll("-", " · ") ?? "Loading address…"}</strong></div>
          <button disabled={!walletAddress} onClick={() => void copyAddress()} aria-label="Copy Address" aria-live="polite" title={copied ? "Copied" : "Copy Address"}><span className="coins-inline-icon">{copied ? <Check size={17} /> : <Copy size={17} />}</span></button>
          <button className="coins-gradient" disabled={!walletAddress} onClick={() => setTransferOpen(true)} aria-label="Transfer" title="Transfer"><span className="coins-inline-icon"><Send size={17} /></span></button>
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
                <div className="coins-gradient flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-white">
                  <Gift size={22} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-sm font-black text-white">
                    Grant Coins
                    <span className="coins-inline-icon"><ShieldCheck size={14} /></span>
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--wallet-muted)]">
                    Admin only — credit Whisper Coins to any user by username.
                  </p>
                </div>
                <span className="coins-inline-icon"><ChevronRight size={18} className="text-[var(--wallet-muted)]" /></span>
              </GlassPanel>
            </Link>
          </motion.section>
        )}
        </div>

        {/* WHAT THE MONEY BUYS. A wallet that only ever sells you more coins is a
            cash register; the reference layouts put the value right under the
            balance. Six chips, every one of them a constant out of lib/coins.ts —
            including the free tier, which is a number people ask about first. */}
        <section className="coins-unlock" aria-label="What coins unlock">
          <div className="coins-section-heading"><h2>What coins unlock</h2></div>
          <div className="coins-unlock-grid">
            {unlockRows.map((row) => (
              <div key={row.id} className={`coins-unlock-chip${row.cost === 0 ? " is-free" : ""}`}>
                <span className="coins-unlock-icon"><row.icon size={15} /></span>
                <span className="coins-unlock-copy">
                  <span className="coins-unlock-label">{row.label}</span>
                  <span className="coins-unlock-note">{row.note}</span>
                </span>
                <span className="coins-unlock-cost">
                  {row.cost === null
                    ? "Free"
                    : row.cost === 0
                      ? "Free"
                      : `${row.cost.toLocaleString()} ${COIN_UNIT}`}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* PREMIUM / VERIFIED. Same card in both clients, same four parts: the
            badge mark, the state in words, the expiry date, and one gradient pill
            that opens the existing review flow. */}
        <section className="coins-premium" aria-label="Verified badge">
          <div className="coins-premium-top">
            <span className="coins-premium-badge">{verifiedNow ? <BadgeCheck /> : <ShieldCheck />}</span>
            <div className="coins-premium-copy">
              <p className="coins-premium-title">
                {verifiedNow
                  ? "Verified badge is live"
                  : verification?.latest?.status === "pending"
                    ? "Review in progress"
                    : "Get the verified badge"}
              </p>
              <p className="coins-premium-sub">
                {verifiedNow
                  ? `Renew before it lapses — a human Whisper Official re-checks every application.`
                  : `${VERIFICATION_COST.toLocaleString()} ${COIN_UNIT} for ${VERIFICATION_PERIOD}, reviewed by a person.`}
              </p>
              {verifiedNow && verification?.latest?.expires_at ? (
                <p className="coins-premium-expiry">
                  <span className="coins-inline-icon"><History size={12} /></span> Verified until {formatVerifiedUntil(verification.latest.expires_at)}
                </p>
              ) : null}
            </div>
          </div>
          <ul className="coins-premium-benefits">
            <li><span className="coins-inline-icon"><Check size={14} /></span> A checkmark on your profile, posts and replies</li>
            <li><span className="coins-inline-icon"><Check size={14} /></span> {VERIFICATION_PERIOD} per approval, renewable from here</li>
            <li><span className="coins-inline-icon"><Check size={14} /></span> Auto-renew only if you switch it on in the review sheet</li>
            {/* Same closer as the review sheet and the native card: the list is
                not the whole list, and that is the part that sells the badge. */}
            <li><span className="coins-inline-icon"><Check size={14} /></span> and lots more…</li>
          </ul>
          <button type="button" className="coins-premium-cta" onClick={() => setVerificationOpen(true)}>
            {verifiedNow ? "Renew badge" : "Apply for verification"}
          </button>
        </section>

        {/* GET WHISPER COINS — one amount field instead of a wall of bundles.
            The quantity is the buyer's choice; the price is the central rate
            applied to it, shown live in the local currency, with the NGN
            settlement amount stated plainly underneath. */}
        <section id="coin-packages" className="coins-buy" aria-label="Buy coins">
          <div className="coins-section-heading"><h2>Get Whisper Coins</h2><span>Via Paystack</span></div>
          <p className="coins-section-hint">{"Choose how many coins you'd like to add."}</p>
          <div className="coins-amount-card">
            <label className="coins-amount-label" htmlFor="coin-amount-input">Enter Coin Amount</label>
            <div className="coins-amount-field">
              <input
                id="coin-amount-input"
                className="premium-input coins-amount-input"
                /* `inputMode="numeric"` rather than `type="number"`: coins are
                   whole numbers, and a number input would let the spinner and
                   locale commas disagree with parseCoinAmountInput. */
                inputMode="numeric"
                autoComplete="off"
                placeholder={MIN_COIN_PURCHASE.toLocaleString()}
                value={coinAmountInput}
                onChange={(event) => setCoinAmountInput(event.target.value)}
                aria-invalid={coinAmountInput.trim() !== "" && !coinAmountValid}
                aria-describedby="coin-amount-hint coin-amount-total"
              />
              <span className="coins-amount-unit">{COIN_UNIT}</span>
            </div>
            <p className="coins-amount-hint" id="coin-amount-hint" aria-live="polite">
              {amountHint ?? (country.ngnRegion
                ? `Rate: 100 ${COIN_UNIT.toLowerCase()} = ₦${NGN_PER_100_COINS.toLocaleString()}`
                : `Rate: 100 ${COIN_UNIT.toLowerCase()} = $${USD_PER_100_COINS}`)}
            </p>
            <div className="coins-amount-total" id="coin-amount-total">
              <span>Total to pay</span>
              <strong>
                {ratesLoading
                  ? <Loader2 size={16} className="animate-spin" aria-label="Loading today's rate" />
                  : localTotal ?? "—"}
              </strong>
            </div>
            {/* The settlement line is always explicit: this merchant account
                charges NGN only, so a buyer whose local currency is something
                else sees the real charge currency before paying, not a
                pretend-local checkout. */}
            <p className="coins-amount-settlement">
              {chargeNairaText === null
                ? "Enter an amount to see the total."
                : country.currency === "NGN"
                  ? `Charged as ${chargeNairaText} NGN via Paystack.`
                  : `Shown in ${country.currency}; charged as ${chargeNairaText} NGN via Paystack — your card network converts automatically.`}
            </p>
            <button
              type="button"
              className="coins-gradient coins-buy-button"
              disabled={!coinAmountValid || ratesLoading || busy !== null}
              onClick={(event) => { if (coinAmountValid) void buyCoins(coinAmount, event.timeStamp); }}
              aria-label="Continue to payment"
            >
              {busy !== null ? "Processing…" : "Continue to Payment"}
            </button>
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
          <div className="coins-history-toolbar">
            <div className="coins-filter-tabs" role="tablist" aria-label="Transaction filters">
              {HISTORY_FILTERS.map((filter) => (
                <button
                  key={filter.id}
                  type="button"
                  role="tab"
                  aria-selected={historyFilter === filter.id}
                  className={`coins-filter-tab${historyFilter === filter.id ? " is-on" : ""}`}
                  onClick={() => setHistoryFilter(filter.id)}
                >
                  {filter.label}
                </button>
              ))}
            </div>
            <button type="button" className="coins-refresh" onClick={() => void handleRefresh()} disabled={refreshing}>
              <span className="coins-inline-icon"><RefreshCw size={13} className={refreshing ? "animate-spin" : undefined} /></span><span>Refresh</span>
            </button>
          </div>
          <TransactionHistory
            transactions={transactions}
            visibleCount={visibleCount}
            loadingMore={loadingMore}
            hasMore={hasMore}
            onShowMore={handleShowMore}
            onShowLess={handleShowLess}
            onOpenReceipt={handleOpenReceipt}
            receiptLoadingId={receiptLoadingId}
            filter={historyFilter}
            emptyArt
          />
        </div>
      </div>

      {/* The rail's fourth slot: everything that belongs to a wallet but not to
          a purchase. Rows, not a menu — three destinations never earned a popup. */}
      <Modal open={moreOpen} onClose={() => setMoreOpen(false)} title="Wallet" variant="center" size="sm">
        <div className="coins-more">
          <button type="button" className="coins-more-row" onClick={() => { setMoreOpen(false); void copyAddress(); }}>
            <span className="coins-more-icon"><Wallet size={16} /></span>
            <span className="coins-more-copy"><strong>Copy my address</strong><small>{walletAddress ? maskWalletAddress(walletAddress) : "Loading address…"}</small></span>
          </button>
          <button type="button" className="coins-more-row" onClick={() => { setMoreOpen(false); void handleRefresh(); }}>
            <span className="coins-more-icon"><RefreshCw size={16} /></span>
            <span className="coins-more-copy"><strong>Refresh balance</strong><small>Live updates arrive on their own; this one is for when you are impatient.</small></span>
          </button>
          <button type="button" className="coins-more-row" onClick={() => { setMoreOpen(false); setVerificationOpen(true); }}>
            <span className="coins-more-icon"><ShieldCheck size={16} /></span>
            <span className="coins-more-copy"><strong>Verified badge</strong><small>{verifiedNow ? "Active — renew before it lapses." : `${VERIFICATION_COST.toLocaleString()} ${COIN_UNIT} · ${VERIFICATION_PERIOD} · human review`}</small></span>
          </button>
        </div>
      </Modal>

      <VerificationModal
        open={verificationOpen}
        onClose={() => setVerificationOpen(false)}
        onStatusChange={setVerification}
      />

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
