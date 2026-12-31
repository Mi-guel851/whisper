import { PopupTextInput } from "@/components/PopupTextInput";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Clipboard from "expo-clipboard";
import { router, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Svg, { Circle, Path } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CoinMembershipPlans } from "@/components/coins/CoinMembershipPlans";
import { CoinMembershipStatus } from "@/components/coins/CoinMembershipStatus";
import { CoinActionRail } from "@/components/coins/CoinActionRail";
import { CoinFilterTabs, CoinHistoryEmpty, CoinHistoryHeading, CoinHistoryRow, filterTransactions } from "@/components/coins/CoinHistoryList";
import { CoinPill } from "@/components/coins/CoinPill";
import { ConfirmSheet, Sheet, SheetRow } from "@/components/Sheet";
import { Screen } from "@/components/Screen";
import {
  LazyCoinReceiptSheet,
  LazyFlyingCoins,
  LazyTransferCoinsSheet,
  LazyVerificationSheet,
  preloadCoinReceiptSheet,
  preloadFlyingCoins,
  preloadTransferCoinsSheet,
  preloadVerificationSheet,
} from "@/components/lazySheets";
import { scheduleIdleTask } from "@/lib/idleTask";
import { shouldRevalidate, SWR_TTL } from "@/lib/freshness";
import { COIN_UNIT, HARD_CAP_COIN_PURCHASE, HISTORY_FILTERS, MIN_COIN_PURCHASE, NGN_PER_100_COINS, USD_PER_100_COINS, ensureWallet, fetchTransactions, fetchWallet, isPurchasableCoinAmount, parseCoinAmountInput, type HistoryFilter, type WalletReceipt } from "@/lib/coins";
import { localPriceForCoins } from "@/lib/currency";
import { cacheKey, peekCacheSync, writeCache } from "@/lib/offlineCache";
import { failedTransferReceipt, toSheetReceipt, useWalletReceipts } from "@/lib/coinLedger";
import { formatCoins } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { useMembership } from "@/lib/membership";
import { coinPurchasesAllowed, describeOutcome, useCoinPricing, useCoinPurchase } from "@/lib/paystack";
import { COIN_PURCHASE_UNAVAILABLE_MESSAGE } from "../../shared/coinPurchasePolicy";
import { supabase } from "@/lib/supabase";
import { useUserId } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { COLORS, FILLS, GLASS, useStyles } from "@/lib/theme";
import { walletActionGradient, walletBg, walletCard, WALLET_CYAN, WALLET_DIAGONAL_END, WALLET_DIAGONAL_START, walletOnGradient, accentLine, accentWash, cardLine, heroFill, heroInk, heroLine, sectionAccent, walletInk, walletMuted } from "@/lib/walletTheme";
import { fetchMyVerificationStatus, isLiveExpiry, verificationAvailable, type VerificationStatus } from "@/lib/verification";
import type { CoinTransaction, Wallet } from "@/lib/types";
import { subscribePostgres } from "@/lib/realtimeDispatch";
import type { BadgeType, MembershipTier } from "../../shared/membership";

// Reference wallet layout; live balance, payment and receipt flows are preserved.
const FETCH_SIZE = 20;
const HISTORY_PAGE_SIZE = 4;

export default function CoinsScreen() {
  const styles = useStyles(makeStyles);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const historyY = useRef(0);
  const userId = useUserId();
  const currentWalletUser = useRef(userId);
  currentWalletUser.current = userId;
  const { showToast } = useToast();
  const { purchase, ready, unavailableReason, recoveredPayment } = useCoinPurchase(userId);
  const pricing = useCoinPricing(userId);

  /* FRAME-ONE WALLET: balance and history seed from MMKV so the coins page
     opens painted - the glitch-and-wait was an empty page awaiting two
     network round-trips. Refresh lands on top and rewrites the cache. */
  const [wallet, setWallet] = useState<Wallet | null>(() =>
    userId ? peekCacheSync<Wallet>(cacheKey("coins:wallet", userId))?.data ?? null : null
  );
  const [transactions, setTransactions] = useState<CoinTransaction[]>(() =>
    userId ? peekCacheSync<CoinTransaction[]>(cacheKey("coins:history", userId))?.data ?? [] : []
  );
  const [visibleCount, setVisibleCount] = useState(HISTORY_PAGE_SIZE);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  /* THE CUSTOM COIN AMOUNT — no packages any more. The raw field text lives
     in `coinAmountInput`; everything derived (parsed quantity, validity, the
     charge, the local total) comes from the central constants in lib/coins.ts
     and lib/currency.ts, never restated here. */
  const [coinAmountInput, setCoinAmountInput] = useState("");
  const [buying, setBuying] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [cancelNotice, setCancelNotice] = useState(false);
  const handleReceiptError = useCallback(
    (message: string) => showToast(message, { variant: "error" }),
    [showToast]
  );

  /* Receipt state, the loading guard and the two-path open logic are shared with
     `app/coin-history.tsx` (`lib/coinLedger.ts`) — a row must mean the same
     thing on both surfaces, and `toSheetReceipt` is not a copy-paste target. */
  const { receipt, receiptLoadingId, open: openReceiptFor, close: closeReceipt, setReceipt } = useWalletReceipts(handleReceiptError);
  const [copied, setCopied] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [refreshing, setRefreshing] = useState(false);
  /* The rail's fourth slot is a small sheet on web — three wallet destinations,
     not a second page. This matches it, and `/coin-history` stays reachable as
     a deep link for the full ledger. */
  const [moreOpen, setMoreOpen] = useState(false);
  const [coinsFlying, setCoinsFlying] = useState(false);
  const [verificationOpen, setVerificationOpen] = useState(false);
  /* LAZY SHEETS, OPENED-ONCE. Transfer/receipt/verification/flying-coins
     are lazy modules (components/lazySheets.tsx), mounted on first
     open and retained after, so the slide-down exit keeps its surface
     and no sheet module evaluates inside this route's push transition.
     The modules preload staggered on idle below — and on press-in of the
     controls that open them — so first open is not a load either. */
  const idlePreloads = useRef<ReturnType<typeof scheduleIdleTask>[]>([]);
  const transferMounted = useRef(false);
  if (transferOpen) transferMounted.current = true;
  const verificationMounted = useRef(false);
  if (verificationOpen) verificationMounted.current = true;
  const receiptMounted = useRef(false);
  if (receipt) receiptMounted.current = true;
  const flyingMounted = useRef(false);
  if (coinsFlying) flyingMounted.current = true;
  /* Focus-gated: this screen is background-prefetched, and a shell mounted
     behind the stack must not evaluate its sheets at boot. The preload
     stagger starts when the user actually arrives. */
  useFocusEffect(useCallback(() => {
    const preloads = [preloadTransferCoinsSheet, preloadVerificationSheet, preloadCoinReceiptSheet, preloadFlyingCoins];
    const timers = preloads.map((preload, index) =>
      setTimeout(() => {
        const task = scheduleIdleTask(preload);
        idlePreloads.current.push(task);
      }, 600 * (index + 1)),
    );
    return () => {
      timers.forEach(clearTimeout);
      idlePreloads.current.forEach((task) => task.cancel());
      idlePreloads.current = [];
    };
  }, []));
  /* Where the buy and membership sections start, so action tiles and prompts
     can scroll straight to them. `onLayout` on each section writes its Y. */
  const buyY = useRef(0);
  const plansY = useRef(0);
  const amountInputRef = useRef<TextInput>(null);
  const [verification, setVerification] = useState<VerificationStatus | null>(null);
  const {
    state: membershipState,
    loading: membershipLoading,
    error: membershipError,
    refresh: refreshMembership,
  } = useMembership();
  const [chosenPlan, setChosenPlan] = useState<MembershipTier | null>(null);
  const activePlan: MembershipTier = chosenPlan ?? (membershipState?.tier === "gold" ? "gold" : "premium");
  const previewTier: MembershipTier = chosenPlan ?? membershipState?.tier ?? "free";
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const walletLoadGeneration = useRef(0);
  const walletLoadedAt = useRef(0);
  useEffect(() => () => { walletLoadGeneration.current++; }, []);
  const load = useCallback(async () => {
    const generation = ++walletLoadGeneration.current;
    if (!userId) return;
    await ensureWallet(userId);
    const [row, history] = await Promise.all([fetchWallet(userId), fetchTransactions(userId, FETCH_SIZE, 0)]);
    if (generation !== walletLoadGeneration.current || currentWalletUser.current !== userId) return;
    void writeCache(cacheKey("coins:wallet", userId), row);
    void writeCache(cacheKey("coins:history", userId), history);
    walletLoadedAt.current = Date.now();
    setWallet(row);
    setTransactions(history);
    setHasMore(history.length === FETCH_SIZE);
  }, [userId]);

  useEffect(() => {
    if (!recoveredPayment || recoveredPayment.userId !== userId) return;
    walletLoadGeneration.current++;
    setWallet(current => ({ balance: recoveredPayment.balance, wallet_address: current?.wallet_address ?? null }));
    vibrate("success");
    showToast(`${formatCoins(recoveredPayment.coins)} Whisper Coins added to your wallet!`, { variant: "success" });
    setVisibleCount(HISTORY_PAGE_SIZE);
    void load().catch(() => {});
  }, [load, recoveredPayment, userId, showToast]);

  useEffect(() => {
    const task = scheduleIdleTask(() => {
      load().catch(() => {
        showToast("Couldn't load your wallet.", { variant: "error" });
      });
    });
    return () => task.cancel();
  }, [load, showToast]);

  /* Prefetched shell mounts at boot; without a focus revalidate the first
     real visit can show a boot-time balance. Throttled to the list TTL. */
  useFocusEffect(useCallback(() => {
    if (userId && shouldRevalidate(walletLoadedAt.current, SWR_TTL.list)) {
      walletLoadedAt.current = Date.now();
      void load().catch(() => {});
    }
  }, [userId, load]));

  /* Coins can arrive while the page is open — someone transfers to this
     wallet, or a purchase settles on another device. The web page subscribes
     to the same `coins` update; both stay pinned to the live balance. */
  useEffect(() => {
    if (!userId) return;
    return subscribePostgres(
      { table: "coins", event: "UPDATE", filter: `user_id=eq.${userId}` },
      () => {
        load().catch(() => {
          // A dropped refresh isn't worth a toast; the next one recovers.
        });
      }
    );
  }, [userId, load]);

  /* The verified badge is a flow of its own (`lib/verification.ts`, the web's
     `components/verification/`). The wallet only mirrors its state — and asks
     `verificationAvailable()` first, because the RPC can legitimately be absent
     on a deployment, and a wallet screen must not turn that into an error toast. */
  useEffect(() => {
    if (!userId) {
      setVerification(null);
      return;
    }
    let active = true;
    void (async () => {
      try {
        if (!(await verificationAvailable())) return;
        const status = await fetchMyVerificationStatus();
        if (active) setVerification(status);
      } catch {
        /* No verification on this deployment: the card simply reports the
           unverified state, which is the truth. */
      }
    })();
    return () => {
      active = false;
    };
  }, [userId, wallet]);

  useEffect(() => {
    if (!userId) return;
    void refreshMembership();
  }, [userId, wallet?.balance, refreshMembership]);

  /* Derived buy state — the same derivations the web store makes in
     app/premium/page.tsx: parse the field, check the purchasable range,
     price at the central rate. */
  const coinAmount = parseCoinAmountInput(coinAmountInput);
  const coinAmountValid = isPurchasableCoinAmount(coinAmount) && coinAmount <= HARD_CAP_COIN_PURCHASE;
  const localTotal = coinAmountValid ? localPriceForCoins(coinAmount, pricing.country, pricing.rates) : null;
  const amountHint = coinAmountInput.trim() === "" || coinAmountValid
    ? null
    : coinAmount === null
      ? "Enter a whole number of coins."
      : coinAmount > HARD_CAP_COIN_PURCHASE
        ? `A single payment can settle at most ${HARD_CAP_COIN_PURCHASE.toLocaleString()} coins.`
        : `Minimum purchase is ${MIN_COIN_PURCHASE.toLocaleString()} coins.`;

  const buy = useCallback(
    async (coins: number) => {
      if (!userId || buying) return;
      if (!isPurchasableCoinAmount(coins)) {
        showToast(`Enter a whole number of at least ${MIN_COIN_PURCHASE.toLocaleString()} coins.`, { variant: "warning" });
        return;
      }
      if (!ready) {
        showToast(unavailableReason ?? "Payments not configured.", { variant: "warning" });
        return;
      }
      setBuying(true);
      const outcome = await purchase(coins, { country: pricing.country, rates: pricing.rates });
      setBuying(false);
      if (currentWalletUser.current !== userId) return;
      if (outcome.kind === "credited") {
        setWallet(current => ({ balance: outcome.balance, wallet_address: current?.wallet_address ?? null }));
        vibrate("success");
        // Announce the settled purchase.
        showToast(`${formatCoins(outcome.coins || coins)} Whisper Coins added to your wallet!`, { variant: "success" });
        setVisibleCount(HISTORY_PAGE_SIZE);
        await load();
        return;
      }
      if (outcome.kind === "cancelled") {
        setCancelNotice(true);
        return;
      }
      const described = describeOutcome(outcome, coins);
      showToast(described.message, { variant: described.tone === "error" ? "error" : "subtle" });
    },
    [buying, load, pricing.country, pricing.rates, purchase, ready, showToast, unavailableReason, userId]
  );

  /** Web WalletAddressCard handleCopy — clipboard, haptic, 2s confirmation. */
  const copyAddress = async () => {
    const address = wallet?.wallet_address;
    if (!address) return;
    try { await Clipboard.setStringAsync(address); } catch { showToast("Could not copy your address. Please try again.", { variant: "error" }); return; }
    vibrate("tap");
    setCopied(true);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), 2000);
  };

  /** Web handleShowMore: reveal the next batch, fetching only when empty. */
  const showMore = useCallback(async () => {
    if (loadingMoreRef.current) return;
    const next = visibleCount + HISTORY_PAGE_SIZE;
    if (next <= transactions.length || !hasMore || !userId) {
      setVisibleCount(Math.min(next, transactions.length));
      return;
    }
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const page = await fetchTransactions(userId, FETCH_SIZE, transactions.length);
      setTransactions((current) => {
        const seen = new Set(current.map((tx) => tx.id));
        return [...current, ...page.filter((tx) => !seen.has(tx.id))];
      });
      setHasMore(page.length === FETCH_SIZE);
      setVisibleCount(next);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [visibleCount, transactions.length, hasMore, userId]);

  const showLess = useCallback(() => {
    setVisibleCount(HISTORY_PAGE_SIZE);
  }, []);

  /** The Refresh button, the pull-to-refresh gesture and the header's "View
   *  all" all ride this one call — the same `load` the realtime subscription
   *  fires, so a manual pull can never be a different read than a live update. */
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([load(), refreshMembership()]);
    } catch {
      showToast("Couldn't refresh your wallet.", { variant: "error" });
    } finally {
      setRefreshing(false);
    }
  }, [load, refreshMembership, showToast]);

  const handleMembershipPurchased = useCallback(async () => {
    setVisibleCount(HISTORY_PAGE_SIZE);
    await Promise.all([refreshMembership(), load().catch(() => {})]);
  }, [load, refreshMembership]);

  const handleExplorePlan = useCallback((badge?: BadgeType) => {
    const target: MembershipTier = badge === "white" ? "gold" : "premium";
    setChosenPlan(target);
    scrollRef.current?.scrollTo({ y: Math.max(0, plansY.current - 12), animated: true });
  }, []);

  const handleTopUpNeeded = useCallback(() => {
    scrollRef.current?.scrollTo({ y: Math.max(0, buyY.current - 12), animated: true });
    setTimeout(() => {
      amountInputRef.current?.focus();
    }, 240);
  }, []);

  const scrollToHistory = useCallback(() => {
    scrollRef.current?.scrollTo({ y: Math.max(0, historyY.current - 8), animated: true });
  }, []);

  /**
   * Hands the transfer to the database and shows whatever receipt comes back —
   * the web page's `handleTransfer`. Every rule (address validity, self-
   * transfer, amount, balance) is enforced inside `transfer_whisper_coins`,
   * which settles both balances in one transaction under row locks; a thrown
   * error means nothing was committed and no coins moved.
   */
  const handleTransfer = useCallback(
    async ({ address, amount, idempotencyKey }: { address: string; amount: number; idempotencyKey: string }) => {
      try {
        const { data, error } = await supabase.rpc("transfer_whisper_coins", {
          recipient_address: address,
          coin_amount: amount,
          idempotency_key: idempotencyKey,
        });

        if (error) {
          // A thrown exception means nothing was committed — no coins moved.
          setTransferOpen(false);
          setReceipt(failedTransferReceipt(amount, "We couldn't reach the wallet service. No coins have left your balance."));
          return;
        }

        const result = data as WalletReceipt;
        setTransferOpen(false);
        setReceipt(toSheetReceipt({ ...result, direction: result.direction ?? "out" }));

        if (result.status === "completed") {
          if (typeof result.balance === "number") {
            setWallet((current) => (current ? { ...current, balance: result.balance as number } : current));
          }
          vibrate("tap");
          /* The coins leave. The sheet is already closing — the web's sequence is
             dismiss the form, open the receipt — so the flourish is owned here,
             above both, and only on a completed send. */
          setCoinsFlying(true);
        }

        // Pull the new ledger rows either way; a failed attempt leaves the
        // balance alone but the refresh keeps history authoritative.
        setVisibleCount(HISTORY_PAGE_SIZE);
        await load().catch(() => {});
      } catch {
        setTransferOpen(false);
        setReceipt(failedTransferReceipt(amount, "Something went wrong. No coins have left your balance."));
      }
    },
    [load]
  );

  const goBack = () => {
    if (router.canGoBack && router.canGoBack()) router.back();
    else router.replace("/(tabs)/feed");
  };

  const rows = filterTransactions(transactions, historyFilter);
  const visible = rows.slice(0, visibleCount);
  const expanded = visibleCount > HISTORY_PAGE_SIZE;
  const canExpand = hasMore || rows.length > visibleCount;
  const showMoreButton = canExpand || expanded;

  const address = wallet?.wallet_address ?? null;
  const balance = wallet?.balance ?? 0;
  /* The same two-part test the web page and the card use: the badge has to be
     granted AND still inside its expiry. An expired sweep must never leave a
     live-looking "Active" in the More sheet. */
  const verifiedNow = Boolean(verification?.verified && isLiveExpiry(verification.expires_at));
  const filterLabel = HISTORY_FILTERS.find((entry) => entry.id === historyFilter)?.label ?? "All";

  return (
    <Screen padded={false} edges={["top", "left", "right"]} ambient={<View style={[StyleSheet.absoluteFill, styles.canvas]} />}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + 40 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* TWO THINGS, EDGES ONLY: back, and the balance. The centred title is
            gone — the page's subject is legible from the pill without a label
            repeating it in the smallest band on the screen. The spacer keeps
            the pill pinned right now that the title's `flex: 1` is gone. */}
        <View style={styles.header} accessibilityRole="header" accessibilityLabel="Whisper Coins">
          <Pressable onPress={goBack} style={[styles.headerButton, styles.headerBackButton]} accessibilityRole="button" accessibilityLabel="Go back"><Ionicons name="chevron-back" size={20} color={walletMuted()} /></Pressable>
          <View style={styles.headerSpacer} />
          <CoinPill
            walletHeader
            frost={false}
            balance={wallet?.balance ?? null}
            loading={wallet === null}
            hint="Show the coin packs"
            onPress={() => {
              vibrate("tap");
              scrollRef.current?.scrollTo({ y: Math.max(0, buyY.current - 12), animated: true });
            }}
          />
        </View>

        {/* --- HERO ---------------------------------------------------------
            The hero is the action rail. The headline figure is gone (2026-10-20)
            — the balance lives in the header pill, once, and the bloom that used
            to sit behind the digits went with them. `Premium Wallet` remains the
            region's accessible name, not a visible row. */}
        <View style={styles.heroCard} accessibilityLabel="Premium Wallet">
          <CoinActionRail
            actions={[
              { id: "buy", label: "Buy Coins", icon: "bag-handle-outline", onPress: () => { vibrate("tap"); scrollRef.current?.scrollTo({ y: Math.max(0, buyY.current - 12), animated: true }); } },
              { id: "send", label: "Send Coins", icon: "send-outline", disabled: !address, onPressIn: preloadTransferCoinsSheet, onPress: () => { vibrate("tap"); setTransferOpen(true); } },
              { id: "history", label: "History", icon: "time-outline", onPress: () => { vibrate("tap"); scrollToHistory(); } },
              { id: "more", label: "More", icon: "ellipsis-horizontal", quiet: true, recordOrigin: true, onPress: () => { vibrate("tap"); setMoreOpen(true); } },
            ]}
          />
        </View>
        {/* Address strip: the address, and ONE way to copy it. It used to carry
            a paper-plane transfer button too, which duplicated the rail's Send
            slot a third time. Sending lives in the rail; copying lives here. */}
        <View style={styles.addressCard} accessibilityLabel="Wallet Address">
          <View style={styles.linkWell}><Ionicons name="link-outline" size={15} color={walletMuted()} /></View>
          <View style={{ flex: 1, minWidth: 0 }}><Text numberOfLines={1} style={styles.addressValue}>{address?.replaceAll("-", " · ") ?? "Loading address…"}</Text></View>
          <Pressable onPress={() => void copyAddress()} disabled={!address} style={styles.smallCopy} accessibilityRole="button" accessibilityLabel="Copy Address" accessibilityState={{ disabled: !address }}><Ionicons name={copied ? "checkmark" : "copy-outline"} size={17} color={sectionAccent()} /></Pressable>
        </View>
        <CoinMembershipStatus
          part="hero"
          state={membershipState}
          previewTier={previewTier}
          onExplorePlan={handleExplorePlan}
          onManage={() => {
            vibrate("tap");
            scrollRef.current?.scrollTo({ y: Math.max(0, plansY.current - 12), animated: true });
          }}
        />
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
          onToast={(message) => showToast(message, { variant: "success" })}
          onLayoutY={(y) => {
            plansY.current = y;
          }}
        />

        <View style={styles.buySection} accessibilityLabel="Buy Coins" onLayout={(event) => { buyY.current = event.nativeEvent.layout.y; }}>
          {/* `.coins-add-head` — icon well, then the title and the line under it.
              Not the uppercase section label; that collapsed the web's hierarchy. */}
          <View style={styles.addHead}>
            <View style={styles.addIcon}>
              <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                <Circle cx={8} cy={8} r={6} stroke={sectionAccent()} strokeWidth={1.8} />
                <Path d="M18.09 10.37A6 6 0 1 1 10.34 18" stroke={sectionAccent()} strokeWidth={1.8} strokeLinecap="round" />
                <Path d="M7 6h1v4" stroke={sectionAccent()} strokeWidth={1.8} strokeLinecap="round" />
                <Path d="m16.71 13.88.7.71-2.82 2.82" stroke={sectionAccent()} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
              </Svg>
            </View>
            <View style={styles.addCopy}>
              <Text style={styles.addTitle}>Add Coins</Text>
              <Text style={styles.addSubtitle}>{coinPurchasesAllowed() ? "Choose how many coins you'd like to add." : COIN_PURCHASE_UNAVAILABLE_MESSAGE}</Text>
            </View>
          </View>
          {coinPurchasesAllowed() ? (
          <View style={styles.amountCard}>
            <View style={styles.amountInputGroup}>
              <Text style={styles.amountLabel}>Enter Coin Amount</Text>
              <View style={styles.amountField}>
                <PopupTextInput
                  ref={amountInputRef}
                  style={styles.amountInput}
                  keyboardType="number-pad"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="100"
                  placeholderTextColor={"rgba(247,244,255,0.32)"}
                  value={coinAmountInput}
                  onChangeText={setCoinAmountInput}
                  maxLength={10}
                  accessibilityLabel="Enter Coin Amount"
                  accessibilityHint={`Whole number, ${MIN_COIN_PURCHASE.toLocaleString()} or more`}
                />
                <Text style={styles.amountUnit} pointerEvents="none">{COIN_UNIT}</Text>
              </View>
              {amountHint ? <Text style={styles.amountHint} accessibilityLiveRegion="polite">{amountHint}</Text> : null}
            </View>
            <View style={styles.amountTotal}>
              <Text style={styles.amountTotalLabel}>Total to pay</Text>
              {localTotal === null && !pricing.ready ? (
                <ActivityIndicator size={16} color={WALLET_CYAN} />
              ) : (
                <Text style={styles.amountTotalValue}>{localTotal ?? "—"}</Text>
              )}
            </View>
            <Pressable
              onPress={() => { if (coinAmountValid) void buy(coinAmount); }}
              disabled={!coinAmountValid || !pricing.ready || buying}
              style={({ pressed }) => [styles.buyButton, pressed && styles.pressed, (!coinAmountValid || !pricing.ready || buying) && styles.buyDisabled]}
              accessibilityRole="button"
              accessibilityLabel="Continue to payment"
            >
              <LinearGradient colors={walletActionGradient()} start={WALLET_DIAGONAL_START} end={WALLET_DIAGONAL_END} style={StyleSheet.absoluteFill} />
              <View style={styles.buyRow}>
                <Ionicons name="card-outline" size={16} color={walletOnGradient()} />
                <Text style={styles.buyText}>{buying ? "Processing…" : "Continue to Payment"}</Text>
              </View>
            </Pressable>
          </View>
          ) : null}
        </View>

        {/* --- YOUR MEMBERSHIP --------------------------------------------- */}
        <CoinMembershipStatus
          part="details"
          state={membershipState}
          previewTier={previewTier}
          onExplorePlan={handleExplorePlan}
          onOpenVerification={() => {
            vibrate("tap");
            setVerificationOpen(true);
          }}
          onThisCycle={() => scrollRef.current?.scrollTo({ y: Math.max(0, buyY.current + 220), animated: true })}
        />

        {/* --- WALLET HISTORY ---------------------------------------------- */}
        <View style={styles.historySection} onLayout={(event) => { historyY.current = event.nativeEvent.layout.y; }}>
          <View style={styles.historyCard}>
            {/* THE WEB'S TOOLBAR, row for row: the filter tabs on the left and
                one Refresh on the right. It replaces a title, a count and a
                "View all" that navigated to a second screen — the web has no
                such screen on this page, and a wallet that answers the same
                question in two different shapes is two products.

                Refresh is not decoration: notifications and the realtime
                subscription are the normal path, and this is the control for
                when someone does not want to wait for one. */}
            <View style={styles.historyToolbar}>
              <View style={styles.historyTabs}>
                <CoinFilterTabs active={historyFilter} onChange={setHistoryFilter} />
              </View>
              <Pressable
                onPress={() => void refresh()}
                disabled={refreshing}
                style={({ pressed }) => [styles.historyRefresh, pressed && styles.pressed, refreshing && styles.disabled]}
                accessibilityRole="button"
                accessibilityLabel="Refresh wallet history"
                accessibilityState={{ disabled: refreshing, busy: refreshing }}
              >
                {refreshing ? (
                  <ActivityIndicator size="small" color={sectionAccent()} />
                ) : (
                  <Ionicons name="refresh-outline" size={13} color={sectionAccent()} />
                )}
                <Text style={styles.historyRefreshText}>Refresh</Text>
              </Pressable>
            </View>

            {/* The web renders this heading inside its ledger, so every surface
                with a ledger has it — including this one. The count describes
                the window, not the wallet: `4 of 12` is the answer to "is there
                more below", and the `+` says the server holds rows this screen
                has not fetched yet. */}
            <CoinHistoryHeading
              visible={visible.length}
              total={historyFilter === "all" ? transactions.length : rows.length}
              filtered={historyFilter !== "all"}
              filterLabel={filterLabel}
              hasMore={historyFilter === "all" ? hasMore : false}
            />

            {rows.length === 0 ? (
              <CoinHistoryEmpty
                filtered={transactions.length > 0}
                filterLabel={filterLabel}
                onShowAll={historyFilter !== "all" ? () => setHistoryFilter("all") : undefined}
              />
            ) : (
              <>
                <View style={styles.historyRows}>
                  {visible.map((tx) => (
                    <CoinHistoryRow
                      key={tx.id}
                      tx={tx}
                      loading={receiptLoadingId === tx.id}
                      onPressIn={preloadCoinReceiptSheet}
                      onPress={() => void openReceiptFor(tx)}
                    />
                  ))}
                </View>
                {showMoreButton ? (
                  <Pressable
                    onPress={() => (canExpand ? void showMore() : showLess())}
                    disabled={loadingMore}
                    style={({ pressed }) => [styles.moreButton, pressed && styles.pressed]}
                    accessibilityRole="button"
                  >
                    {loadingMore ? (
                      <>
                        <ActivityIndicator size="small" color={walletMuted()} />
                        <Text style={styles.moreText}>Loading…</Text>
                      </>
                    ) : canExpand ? (
                      <>
                        <Text style={styles.moreText}>Show more</Text>
                        <Ionicons name="chevron-down" size={15} color={walletMuted()} />
                      </>
                    ) : (
                      <>
                        <Text style={styles.moreText}>Show less</Text>
                        <Ionicons
                          name="chevron-down"
                          size={15}
                          color={walletMuted()}
                          style={{ transform: [{ rotate: "180deg" }] }}
                        />
                      </>
                    )}
                  </Pressable>
                ) : null}
              </>
            )}
          </View>
        </View>
      </ScrollView>

      {/* Sent → the coins go. One layer, 880ms, then it is not in the tree. */}
      {flyingMounted.current ? (
        <Suspense fallback={null}>
          <LazyFlyingCoins active={coinsFlying} onDone={() => setCoinsFlying(false)} />
        </Suspense>
      ) : null}

      {transferMounted.current ? (
        <Suspense fallback={null}>
          <LazyTransferCoinsSheet
            visible={transferOpen}
            onClose={() => setTransferOpen(false)}
            balance={balance}
            ownAddress={address}
            onSubmit={handleTransfer}
          />
        </Suspense>
      ) : null}
      {verificationMounted.current ? (
        <Suspense fallback={null}>
          <LazyVerificationSheet
            visible={verificationOpen}
            onClose={() => setVerificationOpen(false)}
            onStatusChange={setVerification}
            /* Badge eligibility needs a membership, not a paid badge application. */
            onOpenMembership={(badge) => {
              setVerificationOpen(false);
              handleExplorePlan(badge);
            }}
          />
        </Suspense>
      ) : null}
      {/* THE RAIL'S FOURTH SLOT — the web's `coins-more` modal, same rows and
          the same copy. It is a sheet of destinations, not a page: two of the
          three are actions on the wallet you are already looking at, and sending
          someone to a separate history screen to reach "refresh" was the one
          place the two clients disagreed about what "More" means. Send Coins is
          deliberately NOT one of them: it already has its own slot in the rail,
          and a second one here made one action look like two features. */}
      <Sheet visible={moreOpen} onClose={() => setMoreOpen(false)} title="Wallet" variant="center">
        <CoinPill balance={wallet?.balance ?? null} />
        <SheetRow
          icon="wallet-outline"
          label="Copy Address"
          detail={address ? maskWalletAddress(address) : "Loading address…"}
          onPress={() => {
            setMoreOpen(false);
            void copyAddress();
          }}
          showChevron={false}
        />
        <SheetRow
          icon="refresh-outline"
          label="Refresh balance"
          detail="Live updates arrive on their own; this one is for when you are impatient."
          onPress={() => {
            setMoreOpen(false);
            void refresh();
          }}
          showChevron={false}
        />
        <SheetRow
          icon="shield-checkmark-outline"
          label="Verified badge"
          detail={
            verifiedNow
              ? "Active — linked to your membership."
              : "Free application · eligible membership · human review"
          }
          onPressIn={preloadVerificationSheet}
          onPress={() => {
            setMoreOpen(false);
            setVerificationOpen(true);
          }}
          showChevron={false}
        />
      </Sheet>

      <ConfirmSheet visible={cancelNotice} title="Payment window closed" onConfirm={() => setCancelNotice(false)} onCancel={() => setCancelNotice(false)} />
      {/* `onRetry` can only ever surface on a failed *transfer*: the sheet
          renders it behind `!success`, and a ledger-built receipt is always
          completed because the row exists only once the balance moved. */}
      {receiptMounted.current ? (
        <Suspense fallback={null}>
          <LazyCoinReceiptSheet
            receipt={receipt}
            onClose={closeReceipt}
            onRetry={() => {
              setReceipt(null);
              setTransferOpen(true);
            }}
          />
        </Suspense>
      ) : null}
    </Screen>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    canvas: { backgroundColor: walletBg()},
    /* `.coins-header { min-height: 44px; margin-bottom: 8px }` */
    header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8, minHeight: 44 },
    /* `.coins-icon-button { width: 36px; height: 36px }`, and the first child
       (the back control) wears `hero-fill` + muted ink rather than the accent
       wash: leaving the page is not the page's accent action. */
    headerButton: { width: 36, height: 36, flexShrink: 0, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: heroFill() },
    headerBackButton: { borderRadius: 18 },
    /* The header's title text is gone (2026-10-20); this is the flexible gap
       that keeps the back button left and the pill right. */
    headerSpacer: { flex: 1, minWidth: 0 },

    page: { paddingHorizontal: 16, paddingTop: 12, width: "100%", maxWidth: 760, alignSelf: "center" },

    /* --- HERO ---
       No plate and no figure: the rail is the hero. The balance is in the
       header pill, so there is nothing here to light with a bloom. */
    /* `.coins-hero { padding: 6px 4px 4px }` */
    heroCard: { paddingTop: 6, paddingBottom: 4, paddingHorizontal: 4, backgroundColor: "transparent" },

    /* --- WALLET ADDRESS ---
       A compact line, not a card: a muted mark, the truncated address, and two
       round icon buttons. 30 + 38 + 38 with 8px gaps leaves the identifier
       plenty of room at 360dp and keeps the row at one line height. */
    /* `.coins-address { gap: 8px; margin-top: 10px; padding: 6px 4px 6px 8px }` */
    addressCard: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 50, paddingTop: 6, paddingBottom: 6, paddingLeft: 8, paddingRight: 4, marginTop: 10, borderRadius: 14 },
    linkWell: { width: 30, height: 30, flexShrink: 0, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: heroFill(), borderWidth: 1, borderColor: heroLine() },
    addressValue: { color: walletMuted(), fontSize: 12, lineHeight: 18, fontWeight: "600" },
    smallCopy: { width: 38, height: 38, flexShrink: 0, borderRadius: 19, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: accentLine(), backgroundColor: accentWash(true) },
    /* `.coins-address button.coins-gradient` — size and gradient only. Its
       `box-shadow` is not reproduced: view shadows on controls are banned app
       wide (`native-flat-controls`), and a 38dp pill does not need one. */
    /* `.coins-history-toolbar { display: flex; flex-wrap: wrap; gap: 8px;
       margin-bottom: 10px }` with `.coins-filter-tabs { flex: 1 0 100% }`:
       the four tabs always own a full row, and Refresh wraps under them, pushed
       right by `margin-left: auto`. That is the web's actual layout at every
       width — squeezing four tabs and a pill onto one line is the version that
       clips a label on a 320dp phone. */
    historyToolbar: { flexDirection: "column", alignItems: "stretch", gap: 8, marginBottom: 10 },
    historyTabs: { alignSelf: "stretch" },
    historyRefresh: {
      alignSelf: "flex-end",
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: 30,
      paddingHorizontal: 12,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: accentLine(),
      backgroundColor: accentWash(true),
    },
    /* `.coins-refresh { color: var(--wallet-accent); font-weight: 700 }` */
    historyRefreshText: { color: sectionAccent(), fontSize: 11.5, fontWeight: "700" },
    pressed: { opacity: 0.85 },
    disabled: { opacity: 0.5 },

    /* --- SECTIONS --- */
    sectionHead: { gap: 2, marginBottom: 10 },
    sectionTitleRow: { flexDirection: "row", alignItems: "baseline", gap: 8, marginBottom: 10 },
    sectionTitle: { color: walletMuted(), fontSize: 12, lineHeight: 16, fontWeight: "700", letterSpacing: .9, textTransform: "uppercase" },

    /* --- GET WHISPER COINS ---
       One amount card instead of a bundle grid (2026-11-02), the web's
       `.coins-amount-card` section for section. Single column, full width —
       there is no grid to keep square, and nothing in the card changes height
       as the buyer types. */
    buySection: { marginTop: 24 },
    /* `.coins-add-head { display: flex; align-items: center; gap: 10px; margin-bottom: 10px }` */
    addHead: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 10 },
    /* `.coins-add-icon { width: 36px; height: 36px; border-radius: 12px }` */
    addIcon: { width: 36, height: 36, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: accentWash() },
    addCopy: { flex: 1, minWidth: 0 },
    /* `.coins-add-head h2 { font-size: 16px; line-height: 20px; font-weight: 800; text-transform: none }` */
    addTitle: { color: walletInk(), fontSize: 16, lineHeight: 20, fontWeight: "800" },
    /* `.coins-add-head p { font-size: 12px; line-height: 16px }` */
    addSubtitle: { marginTop: 2, color: walletMuted(), fontSize: 12, lineHeight: 16 },
    /* `.coins-amount-card { padding: 16px; border-radius: var(--wallet-radius-card);
       background: var(--wallet-card); border: 1px solid var(--wallet-card-line) }` */
    amountCard: { padding: 16, borderRadius: 16, backgroundColor: walletCard(), borderWidth: 1, borderColor: cardLine(), gap: 10 },
    amountInputGroup: { gap: 4 },
    /* `.coins-amount-label { font-size: 11px; uppercase; letter-spacing: .8px }` */
    amountLabel: { color: walletInk(), fontSize: 13, lineHeight: 18, fontWeight: "700", letterSpacing: 0, paddingLeft: 14, marginBottom: 6 },
    /* `.coins-amount-field { position: relative }` with the unit absolutely
       placed at the field's trailing edge. */
    amountField: { position: "relative" },
    /* `.coins-amount-input` — the web field is 20px/800 with a reserved
       trailing area for the unit. */
    amountInput: {
      height: 48,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: cardLine(),
      backgroundColor: heroFill(),
      color: walletInk(),
      fontSize: 20,
      lineHeight: 26,
      fontWeight: "800",
      fontVariant: ["tabular-nums"],
      paddingHorizontal: 14,
      paddingRight: 76,
      paddingVertical: 0,
      textAlignVertical: "center",
      includeFontPadding: false,
    },
    /* `top: 50%` on the web. A 48px line box is what actually centres the unit
       on iOS, where textAlignVertical is ignored. */
    amountUnit: { position: "absolute", right: 14, top: 0, height: 48, lineHeight: 48, textAlignVertical: "center", color: walletMuted(), fontSize: 10, fontWeight: "700", letterSpacing: .8, textTransform: "uppercase" },
    /* `.coins-amount-hint { font-size: 11px; color: var(--wallet-muted) }` */
    amountHint: { color: walletMuted(), fontSize: 11, lineHeight: 15, paddingLeft: 14 },
    /* `.coins-amount-total` — the hero-fill row: label left, figure right. */
    amountTotal: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 12, backgroundColor: heroFill(), borderWidth: 1, borderColor: heroLine() },
    amountTotalLabel: { color: walletMuted(), fontSize: 11, fontWeight: "600" },
    amountTotalValue: { color: walletInk(), fontSize: 17, lineHeight: 22, fontWeight: "800", fontVariant: ["tabular-nums"] },
    buyDisabled: { opacity: 0.6 }, // web: disabled:opacity-60
    /* `.coins-buy-button { min-height: 40px; height: 40px; border-radius: 12px }`;
       the web's `0 5px 14px` glow is not reproduced — native controls are flat
       by policy, see `native-flat-controls`. */
    /* `.coins-buy-button { height: 40px; border-radius: 12px }` and the later
       `inline-flex; align-items: center; gap: 8px` — icon beside the label. */
    buyButton: { borderRadius: 12, overflow: "hidden", alignItems: "center", justifyContent: "center", minHeight: 40, height: 40 },
    buyRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, zIndex: 1 },
    buyText: { color: heroInk(), fontSize: 13, fontWeight: "700" },

    /* --- WALLET HISTORY --- */
    historySection: { marginTop: 24 },
    historyCard: { padding: 0 },
    historyRows: { gap: 8 },
    moreButton: {
      marginTop: 16,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 10,
      borderRadius: 16,
      backgroundColor: FILLS[1],
      borderWidth: 1,
      borderColor: GLASS.border,
    },
    moreText: { color: COLORS.textSoft, fontSize: 13, fontWeight: "700" },
  });

/**
 * `0x…3567` — the same short form the web modal prints under "Copy my
 * address". Derived rather than stored: the address is a wallet identifier and
 * the only thing this string is for is recognising it at a glance.
 */
function maskWalletAddress(address: string): string {
  const parts = address.split("-");
  if (parts.length > 2) return `${parts[0]}…${parts[parts.length - 1]}`;
  if (address.length <= 10) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
