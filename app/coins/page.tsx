"use client";
import { AnimatePresence } from "framer-motion";


import "../premium/coins.css";
import { copyText } from "@/lib/clipboard";
import Script from "next/script";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ShieldCheck, ChevronLeft, Copy, Check, History, MoreHorizontal, RefreshCw, SendHorizontal, ShoppingBag, Wallet, CreditCard, Coins, Link2 } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession, peekSession } from "@/lib/supabase/session";
import { peekSwr, writeSwr, swrFresh, swrKey } from "@/lib/swrCache";
import { COIN_UNIT, HARD_CAP_COIN_PURCHASE, MIN_COIN_PURCHASE, isPurchasableCoinAmount, parseCoinAmountInput } from "@/lib/coins";
import { fetchMyVerificationStatus, isLiveExpiry, type VerificationStatus } from "@/lib/verification";
import { canApplyForAnyVerification } from "@/shared/member-verification";
import { useMembership } from "@/lib/membership";
import type { BadgeType, MembershipTier } from "@/shared/membership";
import CoinPill from "@/components/wallet/CoinPill";
import VerificationModal from "@/components/verification/VerificationModal";
import { CountryInfo, getCountryInfo, localPriceForCoins } from "@/lib/currency";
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
import { useToast } from "@/components/ToastProvider";
import { checkoutCallbacks, paymentVerification, type PaymentVerification } from "@/shared/paymentVerification";
import { MASKED_EMAIL } from "@/lib/paystack/shared";
import { useIsNativeApp } from "@/lib/useIsNativeApp";
import {
  COIN_PURCHASE_UNAVAILABLE_MESSAGE,
  externalCoinPurchaseAllowed,
} from "@/shared/coinPurchasePolicy";
import TransferCoinsModal from "@/components/wallet/TransferCoinsModal";
import WalletReceiptModal from "@/components/wallet/WalletReceiptModal";
import TransactionHistory, {
  HISTORY_PAGE_SIZE,
} from "@/components/wallet/TransactionHistory";
import { Skeleton } from "@/components/Skeleton";
import CoinMembershipPlans from "@/components/wallet/CoinMembershipPlans";
import CoinMembershipStatus from "@/components/wallet/CoinMembershipStatus";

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
type PendingPayment = { reference: string; coins: number; at: number };
const pendingKey = (userId: string, reference: string) => `${PENDING_PAYMENT_KEY}:${userId}:${reference}`;

function stashPendingPayment(userId: string, reference: string, coins: number) {
  const payment = JSON.stringify({ reference, coins, at: Date.now() });
  // Durable across tab/browser restarts. The webhook remains the backstop when
  // browser storage is unavailable; never store tokens or payment details here.
  try { localStorage.setItem(pendingKey(userId, reference), payment); }
  catch { try { sessionStorage.setItem(pendingKey(userId, reference), payment); } catch {} }
}
function clearPendingPayment(userId: string, reference: string) {
  for (const storage of [() => localStorage, () => sessionStorage]) {
    try { storage().removeItem(pendingKey(userId, reference)); } catch {}
  }
}
function loadPendingPayments(userId: string): PendingPayment[] {
  const payments = new Map<string, PendingPayment>();
  for (const storage of [() => localStorage, () => sessionStorage]) {
    try {
      const store = storage();
      /* Recover the previous version's single session record for its owner.
         Both reference spellings are checked: the server mints hyphenated
         references now (a Paystack-legal charset), and the older underscore form
         is still sitting in browsers that paid before that change. */
      const legacy = JSON.parse(store.getItem(PENDING_PAYMENT_KEY) ?? "null") as PendingPayment | null;
      if (legacy?.reference?.startsWith(`whisper_${userId}_`) || legacy?.reference?.startsWith(`whisper-${userId}-`)) {
        stashPendingPayment(userId, legacy.reference, legacy.coins);
        store.removeItem(PENDING_PAYMENT_KEY);
      }
      for (let index = 0; index < store.length; index++) {
        const key = store.key(index);
        if (!key?.startsWith(`${PENDING_PAYMENT_KEY}:${userId}:`)) continue;
        const item = JSON.parse(store.getItem(key) ?? "null") as PendingPayment | null;
        if (item && /^[a-zA-Z0-9_-]{1,200}$/.test(item.reference)
          && Number.isSafeInteger(item.coins) && item.coins > 0) payments.set(item.reference, item);
      }
    } catch { /* The signed webhook still settles paid charges. */ }
  }
  return [...payments.values()];
}

export type VerifyOutcome = PaymentVerification;
async function verifyReference(accessToken: string, reference: string): Promise<VerifyOutcome> {
  try {
    const verifyRes = await fetch("/api/paystack/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ reference }),
      signal: AbortSignal.timeout(20_000),
    });
    return paymentVerification(verifyRes.status, await verifyRes.json());
  } catch { return { kind: "network" }; }
}

type WalletSnapshot = {
  balance: number;
  walletAddress: string | null;
  transactions: CoinTransaction[];
  hasMore: boolean;
  countryCode: string | null;
};

export default function CoinsPage() {
  const router = useRouter();
  const { showToast } = useToast();
  /* SWR seed for DISPLAY only: fresh (<20s) revisit skips wallet/history/
     country queries. Purchases, transfers and credits always verify
     server-side; realtime + explicit refresh keep the display true. */
  const [seed] = useState(() => {
    const uid = peekSession()?.user?.id;
    return uid ? peekSwr<WalletSnapshot>(swrKey(uid, "wallet")) : null;
  });
  const [userId, setUserId] = useState(seed ? (peekSession()?.user?.id ?? "") : "");
  const [balance, setBalance] = useState(seed?.value.balance ?? 0);
  const [walletAddress, setWalletAddress] = useState<string | null>(seed?.value.walletAddress ?? null);
  const [transactions, setTransactions] = useState<CoinTransaction[]>(seed?.value.transactions ?? []);
  const [visibleCount, setVisibleCount] = useState(HISTORY_PAGE_SIZE);
  const [hasMore, setHasMore] = useState(seed?.value.hasMore ?? false);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  const [loading, setLoading] = useState(!seed);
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
  const [verificationState, setVerificationState] = useState<{
    userId: string | null;
    status: VerificationStatus | null;
  }>(() => ({ userId, status: null }));
  const verification = verificationState.userId === userId ? verificationState.status : null;
  const setVerification = useCallback(
    (status: VerificationStatus | null) => setVerificationState({ userId, status }),
    [userId],
  );
  const [refreshing, setRefreshing] = useState(false);
  const {
    state: membershipState,
    loading: membershipLoading,
    error: membershipError,
    refresh: refreshMembership,
  } = useMembership();
  const [chosenPlan, setChosenPlan] = useState<MembershipTier | null>(null);
  const activePlan: MembershipTier = chosenPlan ?? (membershipState?.tier === "gold" ? "gold" : "premium");
  const previewTier: MembershipTier = chosenPlan ?? membershipState?.tier ?? "free";
  /* The "changed just now" chip. A wallet in the reference designs shows a
     percentage; Whisper Coins have no price history to derive one from (the rate
     is fixed at NGN_PER_100_COINS / USD_PER_100_COINS), so the honest version is
     the amount this session actually moved, shown for a few seconds. */

  const [countryCode, setCountryCode] = useState<string | null>(seed?.value.countryCode ?? null);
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
      const prev = peekSwr<WalletSnapshot>(swrKey(uid, "wallet"));
      writeSwr(swrKey(uid, "wallet"), {
        balance: walletResult.data?.balance ?? 0,
        walletAddress: walletResult.data?.wallet_address ?? null,
        transactions: txRows,
        hasMore: txRows.length === FETCH_SIZE,
        countryCode: prev?.value.countryCode ?? null,
      } satisfies WalletSnapshot);
    },
    [fetchTransactions]
  );

  useEffect(() => {
    async function init() {
      const session = await getCachedSession();
      if (!session) {
        router.push("/login");
        return;
      }
      setUserId(session.user.id);
      const cached = peekSwr<WalletSnapshot>(swrKey(session.user.id, "wallet"));
      if (cached && swrFresh(cached, "list")) {
        setBalance(cached.value.balance);
        setWalletAddress(cached.value.walletAddress);
        setTransactions(cached.value.transactions);
        setHasMore(cached.value.hasMore);
        setCountryCode(cached.value.countryCode);
        setLoading(false);
        return;
      }

      // Pricing is based on the country the user already gave us at signup
      // (profiles.country_code) — no IP guessing, no picker.
      const { data: profile } = await supabase
        .from("profiles")
        .select("country_code")
        .eq("id", session.user.id)
        .maybeSingle();
      setCountryCode(profile?.country_code || null);
      const prevWallet = peekSwr<WalletSnapshot>(swrKey(session.user.id, "wallet"));
      if (prevWallet) writeSwr(swrKey(session.user.id, "wallet"), { ...prevWallet.value, countryCode: profile?.country_code || null });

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
    if (loadingMoreRef.current) return;
    const next = visibleCount + HISTORY_PAGE_SIZE;

    if (next <= transactions.length || !hasMore) {
      setVisibleCount(Math.min(next, transactions.length));
      return;
    }

    loadingMoreRef.current = true;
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
      loadingMoreRef.current = false;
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
   * (`isPurchasableCoinAmount`) and the local-currency display total
   * (`localPriceForCoins`). The price actually charged is the server's
   * (`/api/paystack/initialize`), computed from the same constants and frozen
   * on the purchase record, so the display cannot promise a number the charge
   * (or the ledger) disagrees with.
   * ------------------------------------------------------------------ */
  /* Store-policy gate: inside the Capacitor shell this page is an app, and
     external checkout for a virtual currency is a store-billing violation
     unless the shell is a directly distributed build that declares it.
     A browser is always allowed. The server enforces the same boundary;
     a gated shell shows no prices and no steering, while balance, history,
     transfers and spending owned coins keep working. */
  const inNativeApp = useIsNativeApp();
  const purchasesAllowed = externalCoinPurchaseAllowed({
    surface: inNativeApp ? "capacitor" : "web",
    distribution: process.env.NEXT_PUBLIC_WHISPER_DISTRIBUTION,
  });
  const coinAmount = parseCoinAmountInput(coinAmountInput);
  const coinAmountValid = isPurchasableCoinAmount(coinAmount) && coinAmount <= HARD_CAP_COIN_PURCHASE;
  const buyRegion: "ngn" | "usd_via_ngn" = country.ngnRegion ? "ngn" : "usd_via_ngn";
  const localTotal = coinAmountValid ? localPriceForCoins(coinAmount, country, rates) : null;
  const amountHint = coinAmountInput.trim() === ""
    ? null
    : coinAmount === null
      ? "Enter a whole number of coins."
      : coinAmount < MIN_COIN_PURCHASE
        ? `Minimum purchase is ${MIN_COIN_PURCHASE.toLocaleString()} coins.`
        : coinAmount > HARD_CAP_COIN_PURCHASE
          ? `A single payment can settle at most ${HARD_CAP_COIN_PURCHASE.toLocaleString()} coins.`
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

  const currentWalletUser = useRef(userId);
  useEffect(() => {
    currentWalletUser.current = userId;
  }, [userId]);
  const checkoutOpen = useRef(false);

  /**
   * Open the purchase ON THE SERVER before anything is charged.
   *
   * The server prices the quantity, writes the pending purchase record and
   * returns the reference + amount the checkout must use. The browser no longer
   * invents either: that row is what the webhook and the fallback verifier
   * compare the gateway's numbers against, and it is the reason a payment made
   * while this tab is closed can still be found and credited.
   *
   * A failure here is a refusal, not a warning: charging a card against a
   * reference the server does not know is how money moves without a record.
   */
  async function beginPurchase(coins: number, accessToken: string): Promise<{
    reference: string;
    amountKobo: number;
    email: string;
  }> {
    const res = await fetch("/api/paystack/initialize", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ coins }), // price list is the server’s (profile country)
      signal: AbortSignal.timeout(20_000),
    });
    const body = await res.json().catch(() => ({} as Record<string, unknown>));
    const reference = (body as { reference?: unknown }).reference;
    const amountKobo = (body as { amountKobo?: unknown }).amountKobo;
    if (!res.ok || typeof reference !== "string" || !Number.isSafeInteger(amountKobo)) {
      const message =
        typeof (body as { error?: unknown }).error === "string"
          ? (body as { error: string }).error
          : "We couldn't start that purchase. Please try again.";
      throw new Error(message);
    }
    return {
      reference,
      amountKobo: Number(amountKobo),
      email: typeof (body as { email?: unknown }).email === "string"
        ? (body as { email: string }).email
        : MASKED_EMAIL,
    };
  }

  async function buyCoins(coins: number) {
    if (!userId || checkoutOpen.current) return;
    if (!isPurchasableCoinAmount(coins) || coins > HARD_CAP_COIN_PURCHASE) {
      showToast(`Enter between ${MIN_COIN_PURCHASE.toLocaleString()} and ${HARD_CAP_COIN_PURCHASE.toLocaleString()} whole coins per payment.`);
      return;
    }
    checkoutOpen.current = true;
    try {
      const session = await getCachedSession();
      if (!session?.access_token || session.user.id !== userId) {
        showToast("You need to be logged in with an email to purchase.");
        return;
      }
      setBusy(`buy-${coins}`);
      const purchase = await beginPurchase(coins, session.access_token);
      await payWithPaystack(coins, purchase.reference, purchase.amountKobo, purchase.email);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Couldn't open the payment window. Please try again.");
      setBusy(null);
      checkoutOpen.current = false;
    }
  }

  async function payWithPaystack(coins: number, reference: string, chargeAmountKobo: number, email: string) {
    const session = await getCachedSession();

    if (!session?.user.email || session.user.id !== userId) {
      showToast("You need to be logged in with an email to purchase.");
      checkoutOpen.current = false;
      return;
    }

    if (!process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY) {
      showToast("Payments are not configured on this deployment. Nothing was charged.");
      checkoutOpen.current = false;
      return;
    }
    /* The inline checkout script is loaded lazily (`next/script`, strategy
       "lazyOnload"), so it can still be in flight on a slow connection — or be
       blocked outright by an extension. Saying "the payment window didn't load"
       is actionable; "payments are unavailable" sends the buyer to support with
       nothing to try. */
    if (!window.PaystackPop) {
      showToast("The payment window didn't load. Check your connection (and any content blocker), then try again — nothing was charged.");
      checkoutOpen.current = false;
      return;
    }

    // This Paystack account only has the NGN channel active (USD requires a
    // separate international-payments approval from Paystack), so every
    // charge goes out in NGN — Paystack still accepts international
    // Visa/Mastercard for NGN charges, the buyer's card network converts.
    // The kobo amount is the one the server wrote on the purchase record;
    // settlement compares it against what Paystack reports, so the quoted
    // price and the charged price cannot drift.

    setBusy(`buy-${coins}`);

    /* The charge is about to leave this browser; remember it so a lost
       confirm (closed app, network blip, transfer still settling) is
       reconciled on the next visit instead of paid-for coins that never
       show up. */
    stashPendingPayment(session.user.id, reference, coins);

    const callbacks = checkoutCallbacks<VerifyOutcome | { kind: "cancelled" }>(
      () => verifyReference(session.access_token, reference), outcome => {
        checkoutOpen.current = false;
        setBusy(null);
        if (currentWalletUser.current !== session.user.id) return;
        if (outcome.kind === "credited") {
          clearPendingPayment(session.user.id, reference);
          setBalance(outcome.balance);
          showToast(`${outcome.coins} Whisper Coins added to your wallet!`);
          setVisibleCount(HISTORY_PAGE_SIZE);
          void refresh(session.user.id).catch(() => {});
        } else if (outcome.kind === "rejected") {
          if (outcome.terminal === true) clearPendingPayment(session.user.id, reference);
          showToast(outcome.error);
        } else if (outcome.kind === "pending") {
          showToast("Your payment is being confirmed — coins will be added automatically.");
        } else if (outcome.kind === "cancelled") {
          showToast("Payment window closed. Any completed payment will still be confirmed.");
        } else {
          showToast("We couldn't confirm your payment yet — we'll keep checking.");
        }
      }, { kind: "cancelled" }, { kind: "network" }, { kind: "network" });
    const handler = window.PaystackPop.setup({
      key: process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY,
      email,
      amount: chargeAmountKobo,
      currency: "NGN",
      metadata: { coins, region: buyRegion, user_id: session.user.id },
      ref: reference,
      callback: () => { void callbacks.onSuccess(); },
      onClose: callbacks.onCancel,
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
    let lastCheck = 0;
    let cursor = 0;
    const reconcile = async () => {
      if (reconcileInFlight.current || checkoutOpen.current || document.visibilityState === "hidden"
        || Date.now() - lastCheck < 30_000) return;
      const payments = loadPendingPayments(userId);
      if (!payments.length) return;
      reconcileInFlight.current = true;
      lastCheck = Date.now();
      try {
        const session = await getCachedSession();
        if (!active || session?.user.id !== userId) return;
        const batch = [...payments.slice(cursor), ...payments.slice(0, cursor)].slice(0, 3);
        cursor = (cursor + batch.length) % payments.length;
        for (const pending of batch) {
          if (!active || checkoutOpen.current) break;
          const outcome = await verifyReference(session.access_token, pending.reference);
          if (!active) return;
          if (outcome.kind === "credited") {
            clearPendingPayment(userId, pending.reference);
            setBalance(outcome.balance);
            showToast(`${outcome.coins || pending.coins} Whisper Coins added to your wallet!`);
            setVisibleCount(HISTORY_PAGE_SIZE);
            await refresh(userId);
          } else if (outcome.kind === "rejected") {
            if (outcome.terminal === true) clearPendingPayment(userId, pending.reference);
            showToast(outcome.error);
          }
          /* pending / network: retain the reference for recovery. */
        }
      } catch { /* A session/network interruption is retryable. */ }
      finally {
        reconcileInFlight.current = false;
      }
    };

    void reconcile();
    const onFocus = () => void reconcile();
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onFocus);
    const poll = window.setInterval(onFocus, 60_000);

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
      window.removeEventListener("online", onFocus);
      window.clearInterval(poll);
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
      return;
    }
    let active = true;
    fetchMyVerificationStatus()
      .then((status) => { if (active) setVerification(status); })
      .catch(() => { if (active) setVerification(null); });
    return () => { active = false; };
  }, [userId, balance, setVerification]);

  useEffect(() => {
    if (!userId) return;
    void refreshMembership();
  }, [userId, balance, refreshMembership]);

  useEffect(() => {
    if (loading) return;
    const hash = window.location.hash;
    if (hash === "#membership-plans" || hash === "#plans-heading") {
      requestAnimationFrame(() => scrollToAnchor("membership-plans"));
    }
  }, [loading]);

  /** The Refresh control and the pull-to-refresh on the native ledger call the
   *  same `refresh` the realtime subscription calls, so a manual pull can never
   *  be a different read than a live update. */
  const handleRefresh = useCallback(async () => {
    if (!userId) return;
    setRefreshing(true);
    try {
      await Promise.all([refresh(userId), refreshMembership()]);
    } catch {
      showToast("Couldn't refresh your wallet.", { variant: "error" });
    } finally {
      setRefreshing(false);
    }
  }, [userId, refresh, refreshMembership, showToast]);

  const handleMembershipPurchased = useCallback(async () => {
    setVisibleCount(HISTORY_PAGE_SIZE);
    await Promise.all([
      refreshMembership(),
      userId ? refresh(userId) : Promise.resolve(),
    ]);
  }, [refresh, refreshMembership, userId]);

  const handleExplorePlan = useCallback((badge?: BadgeType) => {
    const target: MembershipTier = badge === "white" ? "gold" : "premium";
    setChosenPlan(target);
    scrollToAnchor("membership-plans");
  }, []);

  const handleTopUpNeeded = useCallback(() => {
    scrollToAnchor("coin-packages");
    requestAnimationFrame(() => {
      document.getElementById("coin-amount-input")?.focus();
    });
  }, []);

  const verifiedNow = Boolean(
    verification?.verified && isLiveExpiry(verification.expires_at)
  );
  const verificationPending = verification?.latest?.status === "pending";
  const verificationEligible = canApplyForAnyVerification(verification?.member);
  const canOpenVerificationCta = verifiedNow || verificationPending || verificationEligible;

  if (loading) {
    /* The wallet's own frame, emptied: header with its back button and coin
       pill, the four action wells, the address strip, the amount card and
       the first history rows — each in the slot the settled page puts it in,
       so the wallet assembles in place instead of replacing a spinner. */
    return (
      <main className="coins-page theme-bg-gradient relative min-h-screen w-full overflow-x-clip pb-32" aria-busy="true">
        <div className="coins-shell">
          <header className="coins-header">
            <span className="coins-icon-button grid place-items-center" aria-hidden="true">
              <Skeleton width={20} height={20} rounded="sm" />
            </span>
            <span className="coins-header-actions" aria-hidden="true">
              <Skeleton width={92} height={32} rounded="full" />
            </span>
          </header>
          <div className="coins-top">
            <div className="coins-top-main">
              <div className="flex gap-3" aria-hidden="true">
                {Array.from({ length: 4 }, (_, index) => (
                  <Skeleton key={index} width={64} height={64} rounded="lg" />
                ))}
              </div>
              <div className="mt-4 flex items-center gap-3" aria-hidden="true">
                <Skeleton width={36} height={36} rounded="full" />
                <div className="flex-1">
                  <Skeleton height="0.7rem" width="28%" rounded="sm" />
                  <Skeleton className="mt-2" height="0.85rem" width="52%" rounded="sm" />
                </div>
                <Skeleton width={36} height={36} rounded="full" />
              </div>
            </div>
          </div>
          <div className="mt-6" aria-hidden="true">
            <Skeleton height="1.1rem" width="34%" rounded="md" />
            <Skeleton className="mt-3" height="3.25rem" width="100%" rounded="lg" />
            <Skeleton className="mt-3" height="3rem" width="100%" rounded="lg" />
          </div>
          <div className="mt-8 space-y-3" aria-hidden="true">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="flex items-center gap-3">
                <Skeleton width={40} height={40} rounded="lg" />
                <div className="min-w-0 flex-1">
                  <Skeleton height="0.8rem" width={index % 2 ? "42%" : "55%"} rounded="sm" />
                  <Skeleton className="mt-2" height="0.65rem" width="30%" rounded="sm" />
                </div>
                <Skeleton height="0.8rem" width="3rem" rounded="sm" />
              </div>
            ))}
          </div>
        </div>
      </main>
    );
  }

  return <AnimatePresence propagate>{(
    <main className="coins-page relative min-h-screen w-full overflow-x-clip pb-32">
      {/* The one route that calls `window.PaystackPop`, so the one route that
          loads it. `lazyOnload` keeps it off the critical path — the SDK is only
          needed once the user picks a package, which is several taps away, and
          `buyCoins` already guards on `!window.PaystackPop` with a toast. */}
      <Script src="https://js.paystack.co/v1/inline.js" strategy="lazyOnload" />

      <div className="coins-shell">
        <header className="coins-header">
          <button className="coins-icon-button" aria-label="Go back" onClick={() => router.back()}><ChevronLeft size={20} /></button>
          <h1 className="sr-only">Whisper Coins</h1>
          <span className="coins-header-actions">
            <CoinPill balance={balance} />
          </span>
        </header>
        {/* Desktop: hero + address form the left column of `.coins-top`. The
            wrapper is inert on phones — the grid only opens at ≥48rem in
            coins.css. Admin actions live in /admin, not on the wallet. */}
        <div className="coins-top">
        <div className="coins-top-main">
        <section className="coins-hero" aria-label="Premium Wallet">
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
        {/* The address strip: the address and one way to copy it. The paper-plane
            transfer button that used to sit beside the copy icon duplicated the
            rail's Send slot — sending lives in the rail, copying lives here. */}
        <section className="coins-address" aria-label="Wallet Address">
          <span className="coins-link" aria-hidden="true"><Link2 size={15} /></span>
          <div className="coins-address-copy"><p>Wallet Address</p><strong title={walletAddress ?? undefined}>{walletAddress?.replaceAll("-", " · ") ?? "Loading address…"}</strong></div>
          <button disabled={!walletAddress} onClick={() => void copyAddress()} aria-label="Copy Address" aria-live="polite" title={copied ? "Copied" : "Copy Address"}><span className="coins-inline-icon">{copied ? <Check size={17} /> : <Copy size={17} />}</span></button>
        </section>
        <CoinMembershipStatus
          part="hero"
          state={membershipState}
          previewTier={previewTier}
          onExplorePlan={handleExplorePlan}
          onManage={() => scrollToAnchor("membership-plans")}
        />
        </div>

        </div>

        <CoinMembershipPlans
          state={membershipState}
          loading={membershipLoading}
          error={membershipError}
          activePlan={activePlan}
          onSelectPlan={setChosenPlan}
          balance={balance}
          onRetry={() => void refreshMembership()}
          onPurchased={handleMembershipPurchased}
          onTopUpNeeded={handleTopUpNeeded}
          onToast={showToast}
        />

        <section id="coin-packages" className="coins-buy" aria-label="Buy Coins">
          <div className="coins-add-head">
            <span className="coins-add-icon" aria-hidden="true"><Coins size={18} /></span>
            {/* `.coins-section-head` is the tight heading + subheading stack (2px
                gap) shared with the other sections; the row above owns the
                bottom margin, so the override in coins.css zeroes this one. */}
            <div className="coins-section-head">
              <h2>Add Coins</h2>
              <p>{purchasesAllowed ? "Choose how many coins you'd like to add." : COIN_PURCHASE_UNAVAILABLE_MESSAGE}</p>
            </div>
          </div>
          {purchasesAllowed ? (
          <div className="coins-amount-card">
            <div className="coins-amount-input-group">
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
                  placeholder="100"
                  value={coinAmountInput}
                  onChange={(event) => setCoinAmountInput(event.target.value)}
                  aria-invalid={coinAmountInput.trim() !== "" && !coinAmountValid}
                  aria-describedby="coin-amount-hint coin-amount-total"
                />
                <span className="coins-amount-unit">{COIN_UNIT}</span>
              </div>
              <p className={amountHint ? "coins-amount-hint" : "sr-only"} id="coin-amount-hint" aria-live="polite">
                {amountHint ?? `Minimum ${MIN_COIN_PURCHASE.toLocaleString()} coins.`}
              </p>
            </div>
            <div className="coins-amount-total" id="coin-amount-total">
              <span>Total to pay</span>
              <strong>
                {ratesLoading
                  ? <Loader2 size={16} className="animate-spin" aria-label="Loading today's rate" />
                  : localTotal ?? "—"}
              </strong>
            </div>
            <button
              type="button"
              className="coins-gradient coins-buy-button"
              disabled={!coinAmountValid || ratesLoading || busy !== null}
              onClick={() => { if (coinAmountValid) void buyCoins(coinAmount); }}
              aria-label="Continue to payment"
            >
              <CreditCard size={16} aria-hidden="true" />
              {busy !== null ? "Processing…" : "Continue to Payment"}
            </button>
          </div>
          ) : null}
        </section>

        {/* YOUR MEMBERSHIP — cycle usage allowances, verification progress and
            the permanent-unlock reassurance disclosure, replacing the retired
            chat-bubble shelf. */}
        <CoinMembershipStatus
          part="details"
          state={membershipState}
          previewTier={previewTier}
          onExplorePlan={handleExplorePlan}
          onOpenVerification={() => {
            if (!canOpenVerificationCta) return;
            setVerificationOpen(true);
          }}
        />
        <div id="wallet-history" className="coins-history" aria-label="History">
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
          a purchase. Rows, not a menu — three destinations never earned a popup.
          Sending lives in the rail and ONLY in the rail: a second "Send Coins"
          row here made the same action look like two different features. */}
      <Modal open={moreOpen} onClose={() => setMoreOpen(false)} title="Wallet" variant="center" size="sm">
        <div className="coins-more">
          <div className="coins-more-row" aria-label="Wallet Address">
            <span className="coins-more-icon"><Wallet size={16} /></span>
            <span className="coins-more-copy"><strong>Wallet Address</strong><small>{walletAddress ? maskWalletAddress(walletAddress) : "Loading address…"}</small></span>
            <CoinPill balance={balance} />
          </div>
          <button type="button" className="coins-more-row" aria-label="Copy Address" onClick={() => { setMoreOpen(false); void copyAddress(); }}>
            <span className="coins-more-icon">{copied ? <Check size={16} /> : <Copy size={16} />}</span>
            <span className="coins-more-copy"><strong>Copy Address</strong><small>{walletAddress ? maskWalletAddress(walletAddress) : "Loading address…"}</small></span>
          </button>
          <button type="button" className="coins-more-row" onClick={() => { setMoreOpen(false); void handleRefresh(); }}>
            <span className="coins-more-icon"><RefreshCw size={16} /></span>
            <span className="coins-more-copy"><strong>Refresh balance</strong><small>Live updates arrive on their own; this one is for when you are impatient.</small></span>
          </button>
          <button type="button" className="coins-more-row" onClick={() => { setMoreOpen(false); setVerificationOpen(true); }}>
            <span className="coins-more-icon"><ShieldCheck size={16} /></span>
            <span className="coins-more-copy"><strong>Verified badge</strong><small>{verifiedNow ? "Active — linked to your membership." : "Free application · eligible membership · human review"}</small></span>
          </button>
        </div>
      </Modal>

      <VerificationModal
        open={verificationOpen}
        onClose={() => setVerificationOpen(false)}
        onStatusChange={setVerification}
        onOpenMembership={handleExplorePlan}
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
  )}</AnimatePresence>;
}
