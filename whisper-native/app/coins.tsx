import Ionicons from "@expo/vector-icons/Ionicons";
import MaskedView from "@react-native-masked-view/masked-view";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { CoinReceiptSheet } from "@/components/CoinReceiptSheet";
import { CoinActionRail } from "@/components/coins/CoinActionRail";
import { CoinFilterTabs, CoinHistoryEmpty, CoinHistoryRow, filterTransactions } from "@/components/coins/CoinHistoryList";
import { CoinPremiumCard } from "@/components/coins/CoinPremiumCard";
import { CoinPill } from "@/components/coins/CoinPill";
import { CoinUnlockGrid } from "@/components/coins/CoinUnlockGrid";
import { FlyingCoins } from "@/components/coins/FlyingCoins";
import { ConfirmSheet } from "@/components/Sheet";
import { VerificationSheet } from "@/screens/profile/VerificationSheet";
import { Screen } from "@/components/Screen";
import { TransferCoinsSheet } from "@/components/TransferCoinsSheet";
import {
  COIN_PACKAGES,
  COIN_UNIT,
  HISTORY_FILTERS,
  NGN_PER_100_COINS,
  ensureWallet,
  fetchTransactions,
  fetchWallet,
  type CoinPackage,
  type HistoryFilter,
  type WalletReceipt,
} from "@/lib/coins";
import { failedTransferReceipt, toSheetReceipt, useWalletReceipts } from "@/lib/coinLedger";
import { formatCoins } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { describeOutcome, useCoinPricing, useCoinPurchase } from "@/lib/paystack";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { BRAND_GRADIENT, COLORS, FILLS, GLASS, SPRINGS, useStyles } from "@/lib/theme";
import {
  WALLET_ACTION_GRADIENT,
  WALLET_CYAN,
  WALLET_DIAGONAL_END,
  WALLET_DIAGONAL_START,
  WALLET_HERO_BASE_GRADIENT,
  WALLET_HERO_WASH_SLATE,
  WALLET_HERO_WASH_VIOLET,
  WALLET_ON_GRADIENT,
  WALLET_POPULAR_GRADIENT,
  accentLine,
  accentWash,
  heroDimInk,
  heroFill,
  heroInk,
  heroLine,
  sectionAccent,
  walletInk,
  walletMuted,
} from "@/lib/walletTheme";
import { fetchMyVerificationStatus, verificationAvailable, type VerificationStatus } from "@/lib/verification";
import type { CoinTransaction, Wallet } from "@/lib/types";

// Reference wallet layout; live balance, payment and receipt flows are preserved.
const FETCH_SIZE = 20;
const HISTORY_PAGE_SIZE = 4;

/* THE GLOW — two brand washes and a cyan core behind the figure, sized to the
   number rather than to a card. The web's `.coins-hero::before` is the same
   three layers; with no plate under them the hero reads as lit background
   instead of a tile, which is exactly what the reference does with "$742.45". */
const WALLET_HERO_GLOW_AT = { cx: "50%", cy: "34%", rx: "58%", ry: "50%" };
const WALLET_HERO_WASH_VIOLET_AT = { cx: "83%", cy: "24%", rx: "40%", ry: "36.5%" };
const WALLET_HERO_WASH_SLATE_AT = { cx: "12%", cy: "95%", rx: "33.5%", ry: "36%" };

function WalletHeroBackground() {
  return (
    <Svg
      width="100%"
      height="100%"
      style={StyleSheet.absoluteFill}
      preserveAspectRatio="none"
      pointerEvents="none"
    >
      <Defs>
        {/* The base gradient stays part of the system, but it is now the CENTRE
            of a radial rather than a rectangle: a linear plate behind a floating
            figure would draw an edge the design is trying to lose. */}
        <RadialGradient id="wallet-hero-glow" {...WALLET_HERO_GLOW_AT} fx={WALLET_HERO_GLOW_AT.cx} fy={WALLET_HERO_GLOW_AT.cy}>
          <Stop offset="0%" stopColor={WALLET_HERO_BASE_GRADIENT[1]} stopOpacity={0.85} />
          <Stop offset="46%" stopColor={WALLET_HERO_BASE_GRADIENT[0]} stopOpacity={0.42} />
          <Stop offset="100%" stopColor={WALLET_HERO_BASE_GRADIENT[2]} stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="wallet-hero-violet" cx={WALLET_HERO_WASH_VIOLET_AT.cx} cy={WALLET_HERO_WASH_VIOLET_AT.cy} fx={WALLET_HERO_WASH_VIOLET_AT.cx} fy={WALLET_HERO_WASH_VIOLET_AT.cy} rx={WALLET_HERO_WASH_VIOLET_AT.rx} ry={WALLET_HERO_WASH_VIOLET_AT.ry}>
          <Stop offset="0%" stopColor={WALLET_HERO_WASH_VIOLET} stopOpacity={0.5} />
          <Stop offset="100%" stopColor={WALLET_HERO_WASH_VIOLET} stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="wallet-hero-slate" cx={WALLET_HERO_WASH_SLATE_AT.cx} cy={WALLET_HERO_WASH_SLATE_AT.cy} fx={WALLET_HERO_WASH_SLATE_AT.cx} fy={WALLET_HERO_WASH_SLATE_AT.cy} rx={WALLET_HERO_WASH_SLATE_AT.rx} ry={WALLET_HERO_WASH_SLATE_AT.ry}>
          <Stop offset="0%" stopColor={WALLET_HERO_WASH_SLATE} stopOpacity={0.4} />
          <Stop offset="100%" stopColor={WALLET_HERO_WASH_SLATE} stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="wallet-hero-cyan" cx="50%" cy="46%" fx="50%" fy="46%" rx="42%" ry="32%">
          <Stop offset="0%" stopColor={WALLET_ACTION_GRADIENT[0]} stopOpacity={0.16} />
          <Stop offset="100%" stopColor={WALLET_ACTION_GRADIENT[0]} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#wallet-hero-glow)" />
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#wallet-hero-violet)" />
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#wallet-hero-slate)" />
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#wallet-hero-cyan)" />
    </Svg>
  );
}

export default function CoinsScreen() {
  const styles = useStyles(makeStyles);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const historyY = useRef(0);
  const { userId } = useSession();
  const { showToast } = useToast();
  const { purchase, ready, unavailableReason } = useCoinPurchase();
  const pricing = useCoinPricing(userId);

  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [transactions, setTransactions] = useState<CoinTransaction[]>([]);
  const [visibleCount, setVisibleCount] = useState(HISTORY_PAGE_SIZE);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selected, setSelected] = useState<CoinPackage | null>(null);
  /* THE CHOSEN PACKAGE. The reference cards are selectable — the picked one
     wears a gradient ring and lifts — and the ring is presentation only: `buy`
     still charges the package whose Buy button was tapped, and tapping a card
     never opens Paystack. */
  const [chosenCoins, setChosenCoins] = useState<number | null>(null);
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
  const [coinsFlying, setCoinsFlying] = useState(false);
  const [verificationOpen, setVerificationOpen] = useState(false);
  /* Where the buy section starts, so the rail's first tile can scroll to it
     instead of measuring a child. `onLayout` on the section writes it. */
  const buyY = useRef(0);
  const [verification, setVerification] = useState<VerificationStatus | null>(null);
  /* The "+N / −N" chip under the balance: the one honest percentage-free change
     indicator a fixed-rate credit has, since Whisper Coins have no price history
     to derive a percent from. Shown for a few seconds after the number moves. */
  const [balanceDelta, setBalanceDelta] = useState<number | null>(null);
  const previousBalance = useRef<number | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const load = useCallback(async () => {
    if (!userId) return;
    await ensureWallet(userId);
    const [row, history] = await Promise.all([fetchWallet(userId), fetchTransactions(userId, FETCH_SIZE, 0)]);
    setWallet(row);
    setTransactions(history);
    setHasMore(history.length === FETCH_SIZE);
  }, [userId]);

  useEffect(() => {
    load().catch(() => {
      showToast("Couldn't load your wallet.", { variant: "error" });
    });
  }, [load, showToast]);

  /* Coins can arrive while the page is open — someone transfers to this
     wallet, or a purchase settles on another device. The web page subscribes
     to the same `coins` update; both stay pinned to the live balance. */
  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(`wallet:${userId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "coins", filter: `user_id=eq.${userId}` },
        () => {
          load().catch(() => {
            // A dropped refresh isn't worth a toast; the next one recovers.
          });
        }
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, load]);

  useEffect(() => {
    const previous = previousBalance.current;
    previousBalance.current = wallet?.balance ?? null;
    if (previous === null || wallet === null || previous === wallet.balance) return;
    setBalanceDelta(wallet.balance - previous);
    const timer = setTimeout(() => setBalanceDelta(null), 7000);
    return () => clearTimeout(timer);
  }, [wallet]);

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

  const buy = useCallback(
    async (pkg: CoinPackage) => {
      if (!userId || buying) return;
      if (!ready) {
        showToast(unavailableReason ?? "Payments not configured.", { variant: "warning" });
        return;
      }
      setBuying(true);
      setSelected(pkg);
      const outcome = await purchase(pkg, { country: pricing.country, rates: pricing.rates });
      setBuying(false);
      setSelected(null);
      if (outcome.kind === "credited") {
        vibrate("success");
        // Announce the settled purchase.
        showToast(`${formatCoins(pkg.coins)} Whisper Coins added to your wallet!`, { variant: "success" });
        setVisibleCount(HISTORY_PAGE_SIZE);
        await load();
        return;
      }
      if (outcome.kind === "cancelled") {
        setCancelNotice(true);
        return;
      }
      const described = describeOutcome(outcome, pkg.coins);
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
    const next = visibleCount + HISTORY_PAGE_SIZE;
    if (next <= transactions.length || !hasMore || !userId) {
      setVisibleCount(Math.min(next, transactions.length));
      return;
    }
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
      await load();
    } catch {
      showToast("Couldn't refresh your wallet.", { variant: "error" });
    } finally {
      setRefreshing(false);
    }
  }, [load, showToast]);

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
  const filterLabel = HISTORY_FILTERS.find((entry) => entry.id === historyFilter)?.label ?? "All";

  return (
    <Screen padded={false} edges={["top", "left", "right"]} ambient={<View style={[StyleSheet.absoluteFill, styles.canvas]} />}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + 40 }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          /* Pull-to-refresh on the ledger, on the whole screen — the reference
             apps refresh the account, not a section. Same `load` as realtime. */
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={WALLET_CYAN}
            colors={[WALLET_CYAN]}
            progressViewOffset={40}
          />
        }
      >
        <View style={styles.header}>
          <Pressable onPress={goBack} style={[styles.headerButton, styles.headerBackButton]} accessibilityRole="button" accessibilityLabel="Go back"><Ionicons name="chevron-back" size={20} color={walletMuted()} /></Pressable>
          <Text style={[styles.headerTitle, width <= 360 && { fontSize: 16 }]} numberOfLines={1} maxFontSizeMultiplier={1.05}>Whisper Coins</Text>
          {/* THE PILL IN THE HEADER — mark, grouped balance, `COINS`, on the brand
              ramp with its glow, tapping through to the store it already belongs
              to. Same component `app/settings.tsx` and the profile header wear. */}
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

        {/* --- HERO --------------------------------------------------------- */}
        <View style={styles.heroCard} accessibilityLabel="Premium Wallet">
          {/* The bloom is clipped to the figure's half of the hero, so it lights
              the number rather than tinting the whole screen. */}
          <View style={styles.heroGlow} pointerEvents="none">
            <WalletHeroBackground />
          </View>
          {/* Premium Wallet — accessible section name, not another visual row. */}

          {/* The figure the rest of the page defers to: 40dp ramp-inked digits,
              a one-line label above and the unit below. The metadata row reserves
              the delta's space so a live update never moves the action rail. */}
          <View style={styles.balanceFigure}>
            <Text style={styles.balanceLabel}>Current balance</Text>
            <GradientBalance value={balance} />
            <View style={styles.balanceMeta}><Text style={styles.balanceUnit}>Whisper Coins</Text>
            {balanceDelta !== null ? (
              <View style={[styles.delta, balanceDelta < 0 ? styles.deltaOut : null]}>
                <View style={styles.inlineIcon}><Ionicons name={balanceDelta < 0 ? "arrow-up-outline" : "arrow-down-outline"} size={11} color={heroInk()} /></View>
                <Text style={styles.deltaText}>
                  {balanceDelta > 0 ? "+" : "−"}
                  {Math.abs(balanceDelta).toLocaleString()}
                </Text>
              </View>
            ) : null}
            </View>
          </View>

          {/* THE RAIL. Four actions, in the order the reference wallets put them:
              buy, send, look at the ledger, everything else. `More` is a route,
              not a menu — the history screen owns the filter row, the pull to
              refresh and the full list, and a fourth tile that opened a popup of
              two links would be a menu pretending to be a page. Defined inline
              because the labels are the hero's reading order: the source reads
              top-to-bottom the way the screen does. */}
          <CoinActionRail
            actions={[
              {
                id: "buy",
                label: "Buy Coins",
                icon: "bag-handle-outline",
                onPress: () => {
                  vibrate("tap");
                  scrollRef.current?.scrollTo({ y: Math.max(0, buyY.current - 12), animated: true });
                },
              },
              {
                id: "send",
                label: "Send Coins",
                icon: "send-outline",
                disabled: !address,
                onPress: () => {
                  vibrate("tap");
                  setTransferOpen(true);
                },
              },
              {
                id: "history",
                label: "History",
                icon: "time-outline",
                onPress: () => {
                  vibrate("tap");
                  scrollToHistory();
                },
              },
              {
                id: "more",
                label: "More",
                icon: "ellipsis-horizontal",
                quiet: true,
                onPress: () => {
                  vibrate("tap");
                  router.push("/coin-history");
                },
              },
            ]}
          />
        </View>

        {/* --- WALLET ADDRESS ----------------------------------------------
            One line, no card: link mark, truncated address, copy, send. The copy
            control swaps its glyph instead of growing a "Copied" label, so the
            row's height can never change on tap. */}
        <View style={styles.addressCard} accessibilityLabel="Wallet Address">
          <View style={styles.linkWell}><Ionicons name="link-outline" size={15} color={walletMuted()} /></View>
          <View style={{ flex: 1, minWidth: 0 }}><Text numberOfLines={1} style={styles.addressValue}>{address?.replaceAll("-", " · ") ?? "Loading address…"}</Text></View>
          <Pressable onPress={() => void copyAddress()} disabled={!address} style={styles.smallCopy} accessibilityRole="button" accessibilityLabel="Copy Address" accessibilityState={{ disabled: !address }}><Ionicons name={copied ? "checkmark" : "copy-outline"} size={17} color={sectionAccent()} /></Pressable>
          <Pressable onPress={() => { vibrate("tap"); setTransferOpen(true); }} disabled={!address} style={[styles.miniTransfer, !address && styles.disabled]} accessibilityRole="button" accessibilityLabel="Transfer coins"><LinearGradient colors={WALLET_ACTION_GRADIENT} start={WALLET_DIAGONAL_START} end={WALLET_DIAGONAL_END} style={StyleSheet.absoluteFill} /><Ionicons name="send-outline" size={17} color={WALLET_ON_GRADIENT} /></Pressable>
        </View>

        {/* --- WHAT COINS UNLOCK ------------------------------------------- */}
        <CoinUnlockGrid title="What coins unlock" />

        {/* --- PREMIUM / VERIFIED ------------------------------------------ */}
        {/* Same card, same flow as the web store's: the CTA opens
            `screens/profile/VerificationSheet.tsx` — the client's existing
            pitch → pay → pending → verdict machine — and the status this card
            reads is refreshed by that sheet's own `onStatusChange`, so the
            wallet never invents a second opinion about the badge. */}
        <CoinPremiumCard
          status={verification}
          onPress={() => {
            vibrate("tap");
            setVerificationOpen(true);
          }}
        />

        {/* --- BUY COINS ---------------------------------------------------- */}
        <View style={styles.buySection} onLayout={(event) => { buyY.current = event.nativeEvent.layout.y; }}>
          <View style={styles.sectionTitleRow}>
            <Text style={styles.sectionTitle}>Buy Coins</Text>
            <Text style={styles.provider}>Via Paystack</Text>
          </View>
          <View style={styles.packageList}>
            {COIN_PACKAGES.map((pkg, index) => (
              <PackageCard
                key={pkg.coins}
                pkg={pkg}
                price={pricing.ready ? pricing.priceFor(pkg) : null}
                busy={buying && selected?.coins === pkg.coins}
                chosen={chosenCoins === pkg.coins}
                onChoose={() => setChosenCoins((current) => (current === pkg.coins ? null : pkg.coins))}
                onBuy={() => {
                  setChosenCoins(pkg.coins);
                  void buy(pkg);
                }}
                index={index}
              />
            ))}
          </View>
          <Text style={styles.chargeNote}>
            Paystack checkout shows the payment methods available for this transaction, such as card, bank, bank transfer, USSD or QR. Availability depends on your account and transaction.
          </Text>
        </View>

        {/* --- WALLET HISTORY ---------------------------------------------- */}
        <View style={styles.historySection} onLayout={(event) => { historyY.current = event.nativeEvent.layout.y; }}>
          <View style={styles.historyCard}>
            <CoinFilterTabs active={historyFilter} onChange={setHistoryFilter} />
            <View style={styles.historyHead}>
              <View style={styles.historyTitleRow}>
                <Text style={styles.historyTitle}>Wallet History</Text>
              </View>
              <View style={styles.historyHeadActions}>
                {transactions.length > 0 ? (
                  <Text style={styles.historyCount}>
                    {historyFilter === "all"
                      ? `${visible.length} of ${transactions.length}${hasMore ? "+" : ""}`
                      : `${visible.length} of ${rows.length} ${filterLabel.toLowerCase()}`}
                  </Text>
                ) : null}
                <Pressable onPress={() => router.push("/coin-history")} style={styles.viewAll} accessibilityRole="button" accessibilityLabel="Open the full transaction history">
                  <Text style={styles.viewAllText}>View all</Text>
                  <Ionicons name="chevron-forward" size={13} color={heroDimInk()} />
                </Pressable>
              </View>
            </View>

            {rows.length === 0 ? (
              <CoinHistoryEmpty filtered={transactions.length > 0} filterLabel={filterLabel} />
            ) : (
              <>
                <View style={styles.historyRows}>
                  {visible.map((tx) => (
                    <CoinHistoryRow
                      key={tx.id}
                      tx={tx}
                      loading={receiptLoadingId === tx.id}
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
      <FlyingCoins active={coinsFlying} onDone={() => setCoinsFlying(false)} />

      <TransferCoinsSheet
        visible={transferOpen}
        onClose={() => setTransferOpen(false)}
        balance={balance}
        ownAddress={address}
        onSubmit={handleTransfer}
      />
      <VerificationSheet
        visible={verificationOpen}
        onClose={() => setVerificationOpen(false)}
        onStatusChange={setVerification}
        /* A short wallet is the one reason the sheet cannot finish the job; the
           sheet hands that case back here and this scrolls to the packs. */
        onOpenCoins={() => {
          setVerificationOpen(false);
          scrollRef.current?.scrollTo({ y: Math.max(0, buyY.current - 12), animated: true });
        }}
      />
      <ConfirmSheet visible={cancelNotice} title="Cancelled" onConfirm={() => setCancelNotice(false)} onCancel={() => setCancelNotice(false)} />
      {/* `onRetry` can only ever surface on a failed *transfer*: the sheet
          renders it behind `!success`, and a ledger-built receipt is always
          completed because the row exists only once the balance moved. */}
      <CoinReceiptSheet
        receipt={receipt}
        onClose={closeReceipt}
        onRetry={() => {
          setReceipt(null);
          setTransferOpen(true);
        }}
      />
    </Screen>
  );
}

/** Where the buy section starts, so the rail's first tile can scroll to it
    without a `ScrollView` child measuring itself. */
/**
 * THE HEADLINE FIGURE — brand ramp on the type itself, the way `.coins-balance`
 * does it on web with `background-clip: text`. RN has no text background clip, so
 * the digits are a mask over a three-stop gradient: same ink, same direction
 * (cyan → blue → purple), one composited layer instead of a coloured shadow.
 *
 * The mask element carries the real `Text`, so the accessible value, the tabular
 * figures and the shrink-to-fit behaviour all stay properties of the number and
 * not of the paint over it.
 */
function GradientBalance({ value }: { value: number }) {
  const styles = useStyles(makeStyles);
  return (
    <MaskedView
      style={styles.balanceMask}
      maskElement={
        <View style={styles.balanceMaskInner}>
          <Text style={styles.balanceValue} adjustsFontSizeToFit numberOfLines={1} maxFontSizeMultiplier={1.05}>
            <AnimatedBalance value={value} />
          </Text>
        </View>
      }
      androidRenderingMode="software"
    >
      <LinearGradient
        colors={BRAND_GRADIENT}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={StyleSheet.absoluteFill}
      />
    </MaskedView>
  );
}

/**
 * The web hero's count-up balance: framer-motion animates a motion value to
 * the new total over 0.8s with an easeOut curve, rendering
 * `Math.round(latest).toLocaleString()`. Ported to a rAF loop with the
 * matching easeOut easing ([0, 0, 0.58, 1]) — no animation on first paint,
 * only on change.
 */
function AnimatedBalance({ value }: { value: number }) {
  const [display, setDisplay] = useState(value);
  const previous = useRef(value);

  useEffect(() => {
    const from = previous.current;
    const to = value;
    previous.current = value;
    if (from === to) {
      setDisplay(to);
      return;
    }
    const start = Date.now();
    const DURATION = 800;
    let raf: ReturnType<typeof requestAnimationFrame>;
    const tick = () => {
      const t = Math.min(1, (Date.now() - start) / DURATION);
      // cubic-bezier(0, 0, 0.58, 1) — framer-motion's "easeOut", solved.
      const eased = (t2: number) => {
        const u = 1 - t2;
        return 3 * u * u * t2 * 0 + 3 * u * t2 * t2 * 0.58 + t2 * t2 * t2;
      };
      setDisplay(Math.round(from + (to - from) * eased(t)));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  // Thousands separators, always — `formatCoins` is the same promise the web
  // hero makes by calling `.toLocaleString()`.
  return <>{formatCoins(display)}</>;
}

function PackageCard({
  pkg,
  price,
  busy,
  chosen,
  onChoose,
  onBuy,
  index,
}: {
  pkg: CoinPackage;
  /** Null while live FX is still loading — the web shows its spinner then. */
  price: string | null;
  busy: boolean;
  /** The selected card: gradient ring + lift, the reference's chosen state. */
  chosen: boolean;
  onChoose: () => void;
  onBuy: () => void;
  index: number;
}) {
  const styles = useStyles(makeStyles);
  const { width } = useWindowDimensions();
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View style={styles.packageCell} entering={FadeInDown.delay(Math.min(index, 4) * 100).springify()}>
      <Pressable
        onPress={onChoose}
        accessibilityRole="button"
        accessibilityLabel={`${pkg.label}: ${formatCoins(pkg.coins)} ${COIN_UNIT}${pkg.popular ? ", most popular" : ""}`}
        style={({ pressed }) => [
          styles.packageShell,
          pkg.popular && styles.popularShell,
          chosen && styles.packageShellChosen,
          pressed && styles.packageShellPressed,
        ]}
      >
        {/* The ring is the SELECTED state and nothing else — on web it is
            `.coins-package.is-selected::after`, a 1.5px masked gradient. An
            unselected card keeps its hairline, because a bright rim on all four
            cards is the same as a bright rim on none of them. */}
        {chosen ? (
          <LinearGradient
            colors={WALLET_ACTION_GRADIENT}
            start={WALLET_DIAGONAL_START}
            end={WALLET_DIAGONAL_END}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
        ) : null}
        <View style={[styles.packageCard, width <= 360 && { padding: 10 }, pkg.popular && styles.popularCard]}>
          <Text style={styles.packageName} numberOfLines={2}>{pkg.label}</Text>
          <View style={styles.packageStatus}>
            {pkg.popular ? (
              <View style={styles.popularBadge}>
                <LinearGradient colors={WALLET_POPULAR_GRADIENT} start={{ x: 0, y: .5 }} end={{ x: 1, y: .5 }} style={StyleSheet.absoluteFill} />
                <Text style={styles.popularText}>POPULAR</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.packageAmount}>{formatCoins(pkg.coins)}</Text>
          <Text style={styles.packageUnit}>COINS</Text>
          {/* No bonus line: `COIN_PACKAGES` prices every pack at the same rate
              (NGN_PER_100_COINS per 100 coins, USD_PER_100_COINS per 100), so
              there is nothing extra to claim — the rate is the value. */}
          <Text style={styles.packageBonus}>{`1 ${COIN_UNIT.toLowerCase()} = ₦${(NGN_PER_100_COINS / 100).toLocaleString()}`}</Text>
          {/* The web swaps the price for a spinning loader while live FX rates
              are in flight — and disables Buy until they land. */}
          {price === null ? (
            <ActivityIndicator size={16} color={WALLET_CYAN} style={styles.packagePriceLoader} />
          ) : (
            <Text style={styles.packagePrice}>{price}</Text>
          )}
          <Animated.View style={[styles.buyButtonWrap, animatedStyle]}>
            <Pressable
              onPressIn={() => {
                scale.value = withSpring(0.96, SPRINGS.snappy);
              }}
              onPressOut={() => {
                scale.value = withSpring(1, SPRINGS.snappy);
              }}
              onPress={onBuy}
              disabled={busy || price === null}
              style={({ pressed }) => [styles.buyButton, pressed && styles.pressed, (busy || price === null) && styles.buyDisabled]}
              accessibilityRole="button"
              accessibilityLabel={`Buy ${pkg.coins} Whisper Coins`}
            >
              <LinearGradient colors={WALLET_ACTION_GRADIENT} start={WALLET_DIAGONAL_START} end={WALLET_DIAGONAL_END} style={StyleSheet.absoluteFill} />
              <Text style={styles.buyText}>{busy ? "Processing..." : "Buy"}</Text>
            </Pressable>
          </Animated.View>
        </View>
      </Pressable>
    </Animated.View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    canvas: { backgroundColor: GLASS.tint === "light" ? "#f1edff" : "#100d20" },
    header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 12 },
    headerButton: { width: 32, height: 32, flexShrink: 0, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: accentWash() },
    headerBackButton: { borderRadius: 20 },
    headerTitle: { flex: 1, minWidth: 0, textAlign: "center", color: walletInk(), fontSize: 17, lineHeight: 24, fontWeight: "700", letterSpacing: -.3 },

    page: { paddingHorizontal: 16, paddingTop: 12, width: "100%", maxWidth: 760, alignSelf: "center" },

    /* --- HERO ---
       No plate. The hero is transparent and the SVG behind it is only a glow,
       so the balance sits on the page the way the reference's number does. */
    heroCard: { borderRadius: 20, overflow: "hidden", padding: 12, backgroundColor: "transparent" },
    heroGlow: { position: "absolute", top: 0, left: 0, right: 0, height: 176 },

    /* THE FIGURE — one label, one number, one unit, centred, with the glow
       behind them and nothing else in the column. `GradientBalance` owns the
       mask; these two styles are its geometry. */
    balanceFigure: { alignItems: "center", gap: 6, paddingTop: 8, paddingBottom: 2 },
    balanceMask: { alignSelf: "stretch", height: 44 },
    balanceMaskInner: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "transparent" },
    balanceMeta: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 22, marginTop: 4 },
    inlineIcon: { width: 18, height: 18, flexShrink: 0, alignItems: "center", justifyContent: "center" },
    balanceLabel: { color: heroDimInk(), fontSize: 11, lineHeight: 16, fontWeight: "600", letterSpacing: 1.4, textTransform: "uppercase", includeFontPadding: false },
    /* The mask's own ink must be solid: it is the alpha plate, not the colour. */
    balanceValue: { color: "#000000", fontSize: 40, lineHeight: 44, fontWeight: "800", letterSpacing: -1.4, textAlign: "center", fontVariant: ["tabular-nums"], includeFontPadding: false },
    balanceUnit: { color: heroDimInk(), fontSize: 11, lineHeight: 15, fontWeight: "600", letterSpacing: 1.2, textTransform: "uppercase", includeFontPadding: false },
    delta: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 7, paddingVertical: 1, borderRadius: 99, borderWidth: 1, borderColor: "rgba(34,197,94,0.30)", backgroundColor: "rgba(34,197,94,0.16)" },
    deltaOut: { borderColor: "rgba(236,72,153,0.28)", backgroundColor: "rgba(236,72,153,0.14)" },
    deltaText: { color: heroInk(), fontSize: 10, lineHeight: 14, fontWeight: "800", fontVariant: ["tabular-nums"], includeFontPadding: false },

    /* --- WALLET ADDRESS ---
       A compact line, not a card: a muted mark, the truncated address, and two
       round icon buttons. 30 + 38 + 38 with 8px gaps leaves the identifier
       plenty of room at 360dp and keeps the row at one line height. */
    addressCard: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 52, padding: 8, marginTop: 8, borderRadius: 14 },
    linkWell: { width: 30, height: 30, flexShrink: 0, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: heroFill(), borderWidth: 1, borderColor: heroLine() },
    addressValue: { color: walletMuted(), fontSize: 12, lineHeight: 18, fontWeight: "600" },
    smallCopy: { width: 38, height: 38, flexShrink: 0, borderRadius: 19, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: accentLine(), backgroundColor: accentWash(true) },
    miniTransfer: { width: 38, height: 38, flexShrink: 0, borderRadius: 19, alignItems: "center", justifyContent: "center", overflow: "hidden" },
    pressed: { opacity: 0.85 },
    disabled: { opacity: 0.5 },

    /* --- SECTIONS --- */
    sectionTitleRow: { flexDirection: "row", alignItems: "baseline", gap: 8, marginBottom: 12 },
    sectionTitle: { color: walletMuted(), fontSize: 12, lineHeight: 16, fontWeight: "700", letterSpacing: .9, textTransform: "uppercase" },
    provider: { marginLeft: "auto", color: walletMuted(), fontSize: 11 },

    /* --- BUY COINS --- */
    buySection: { marginTop: 24 },
    /* Two flexible columns share the remaining width after the 8px gutter. */
    packageList: { flexDirection: "row", flexWrap: "wrap", gap: 10, alignItems: "stretch" },
    packageCell: { flexBasis: "48%", flexGrow: 1, minWidth: 0 },
    /* The ring: a gradient plate with the card inset 1px on top of it. When the
       card is unselected the plate is the hairline colour, so there is one
       mechanism for both states instead of a second border style. */
    packageShell: { flex: 1, borderRadius: 16, overflow: "hidden", padding: 1, backgroundColor: accentLine() },
    packageShellChosen: { borderRadius: 16 },
    packageShellPressed: { opacity: 0.94 },
    /* `.coins-package.is-popular` on web lifts the border to the accent — the
       same `accentLine()` the chips use, so "popular" is one accent, not a
       second palette. */
    popularShell: { backgroundColor: accentLine() },
    /* Flat card, single ink, one accent: a small label, a bold figure, a price,
       then a full-width gradient CTA. `flex: 1` plus the equal-height row in
       `packageList` keeps every card in the grid the same height. */
    packageCard: { borderRadius: 15, overflow: "hidden", backgroundColor: GLASS.tint === "light" ? "#fff" : "#211b34", padding: 14, gap: 6, alignItems: "center", flex: 1 },
    packageStatus: { minHeight: 16, justifyContent: "center" },
    popularBadge: { alignSelf: "center", overflow: "hidden", borderRadius: 99, paddingHorizontal: 8, paddingVertical: 2 },
    popularCard: { backgroundColor: GLASS.tint === "light" ? "#f8f5ff" : "#25213b" },
    popularText: { color: heroInk(), fontSize: 8, lineHeight: 12, fontWeight: "800", letterSpacing: .6 },
    packageName: { color: walletMuted(), fontSize: 10.5, lineHeight: 14, minHeight: 28, fontWeight: "700", textAlign: "center", textTransform: "uppercase", letterSpacing: .7 },
    packageAmount: { color: walletInk(), fontSize: 30, lineHeight: 34, fontWeight: "800", letterSpacing: -.9, fontVariant: ["tabular-nums"] },
    packageUnit: { color: walletMuted(), fontSize: 9.5, lineHeight: 13, letterSpacing: .8, textTransform: "uppercase" },
    packageBonus: { color: walletMuted(), fontSize: 10, lineHeight: 14, fontWeight: "600", fontVariant: ["tabular-nums"] },
    packagePrice: { color: sectionAccent(), fontSize: 14, lineHeight: 20, fontWeight: "700", fontVariant: ["tabular-nums"] },
    packagePriceLoader: { height: 20 },
    buyDisabled: { opacity: 0.6 }, // web: disabled:opacity-60
    buyButtonWrap: { alignSelf: "stretch", marginTop: 6 },
    buyButton: { borderRadius: 12, overflow: "hidden", alignItems: "center", justifyContent: "center", minHeight: 40 },
    buyText: { color: heroInk(), fontSize: 13, fontWeight: "700" },
    chargeNote: { color: walletMuted(), fontSize: 11, lineHeight: 16, textAlign: "center", marginTop: 14 },

    /* --- WALLET HISTORY --- */
    historySection: { marginTop: 24 },
    historyCard: { padding: 0 },
    historyHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 14, marginBottom: 10, flexWrap: "wrap" },
    historyTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    historyTitle: { color: walletMuted(), fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: .9 },
    historyHeadActions: { flexDirection: "row", alignItems: "center", gap: 10, flexShrink: 0 },
    historyCount: { color: walletMuted(), fontSize: 11, fontVariant: ["tabular-nums"] },
    viewAll: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, borderWidth: 1, borderColor: accentLine(), backgroundColor: accentWash(true) },
    viewAllText: { color: walletInk(), fontSize: 11.5, fontWeight: "700" },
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
