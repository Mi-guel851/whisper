import Ionicons from "@expo/vector-icons/Ionicons";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import Svg, { Defs, LinearGradient as SvgLinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { CoinReceiptSheet } from "@/components/CoinReceiptSheet";
import { CoinsGlyph } from "@/components/CoinsGlyph";
import { BalanceShimmer } from "@/components/coins/BalanceShimmer";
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
import { COLORS, FILLS, GLASS, SPRINGS, useStyles } from "@/lib/theme";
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
  WALLET_RIM_GRADIENT,
  accentLine,
  accentWash,
  heroDimInk,
  heroFill,
  heroInk,
  heroLine,
  heroSoftInk,
  walletInk,
  walletMuted,
} from "@/lib/walletTheme";
import { fetchMyVerificationStatus, verificationAvailable, type VerificationStatus } from "@/lib/verification";
import type { CoinTransaction, Wallet } from "@/lib/types";

// Reference wallet layout; live balance, payment and receipt flows are preserved.
/** The band of light is as tall as the row it travels: the figure's own line box,
 *  plus a hair of air so the gradient fades inside the plate instead of being cut
 *  off by it. */
const SHIMMER_HEIGHT = 76;

const FETCH_SIZE = 20;
const HISTORY_PAGE_SIZE = 4;

/* The wallet's own ink lives in `lib/walletTheme.ts`, because the history route,
   the rail, the pill and this screen all wear it and a literal in a second file
   is a value that can disagree with the first. `tests/brand-gradient.test.mjs`
   pins that file against `app/premium/coins.css` on the web side. */
const WALLET_HERO_WASH_VIOLET_AT = { cx: "83%", cy: "24%", rx: "40%", ry: "36.5%" };
const WALLET_HERO_WASH_SLATE_AT = { cx: "12%", cy: "95%", rx: "33.5%", ry: "36%" };
const WALLET_HERO_STOPS = [
  { offset: "0%", color: WALLET_HERO_BASE_GRADIENT[0] },
  { offset: "65%", color: WALLET_HERO_BASE_GRADIENT[1] },
  { offset: "100%", color: WALLET_HERO_BASE_GRADIENT[2] },
] as const;

/**
 * The web premium-wallet hero, reproduced as layered SVG gradients rather than
 * the app-wide bright cyan/blue/purple CTA ramp. The two soft washes and dark
 * 130° base match `.coins-hero` in app/premium/coins.css.
 */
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
        <SvgLinearGradient id="wallet-hero-base" x1="0%" y1="100%" x2="100%" y2="0%">
          {WALLET_HERO_STOPS.map((stop) => (
            <Stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
          ))}
        </SvgLinearGradient>
        <RadialGradient id="wallet-hero-violet" cx={WALLET_HERO_WASH_VIOLET_AT.cx} cy={WALLET_HERO_WASH_VIOLET_AT.cy} fx={WALLET_HERO_WASH_VIOLET_AT.cx} fy={WALLET_HERO_WASH_VIOLET_AT.cy} rx={WALLET_HERO_WASH_VIOLET_AT.rx} ry={WALLET_HERO_WASH_VIOLET_AT.ry}>
          <Stop offset="0%" stopColor={WALLET_HERO_WASH_VIOLET} stopOpacity={1} />
          <Stop offset="100%" stopColor={WALLET_HERO_WASH_VIOLET} stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="wallet-hero-slate" cx={WALLET_HERO_WASH_SLATE_AT.cx} cy={WALLET_HERO_WASH_SLATE_AT.cy} fx={WALLET_HERO_WASH_SLATE_AT.cx} fy={WALLET_HERO_WASH_SLATE_AT.cy} rx={WALLET_HERO_WASH_SLATE_AT.rx} ry={WALLET_HERO_WASH_SLATE_AT.ry}>
          <Stop offset="0%" stopColor={WALLET_HERO_WASH_SLATE} stopOpacity={1} />
          <Stop offset="100%" stopColor={WALLET_HERO_WASH_SLATE} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#wallet-hero-base)" />
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#wallet-hero-violet)" />
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#wallet-hero-slate)" />
    </Svg>
  );
}

export default function CoinsScreen() {
  const styles = useStyles(makeStyles);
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
          <Text style={styles.headerTitle} numberOfLines={1} maxFontSizeMultiplier={1.05}>Whisper Coins</Text>
          {/* THE PILL IN THE HEADER — mark, grouped balance, `COINS`, on the brand
              ramp with its glow, tapping through to the store it already belongs
              to. Same component `app/settings.tsx` and the profile header wear. */}
          <CoinPill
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
        <View style={styles.heroCard}>
          <WalletHeroBackground />
          <View style={styles.eyebrowRow}>
            <View style={styles.eyebrowPill}><Ionicons name="sparkles" size={12} color={heroSoftInk()} /><Text style={styles.eyebrowText}>Premium Wallet</Text></View>
          </View>

          {/* THE NUMBER. Centred, huge, tabular, with a band of light travelling
              over it. Above it, what it is; below it, the unit; and, for a few
              seconds only when this session moved it, the delta. */}
          <View style={styles.balanceFigure}>
            <Text style={styles.balanceLabel}>Current balance</Text>
            <View style={styles.balanceStage}>
              <Text style={styles.balanceValue} adjustsFontSizeToFit numberOfLines={1}><AnimatedBalance value={balance} /></Text>
              <BalanceShimmer style={StyleSheet.absoluteFill} height={SHIMMER_HEIGHT} />
            </View>
            <Text style={styles.balanceUnit}>Whisper Coins</Text>
            {balanceDelta !== null ? (
              <View style={[styles.delta, balanceDelta < 0 ? styles.deltaOut : null]}>
                <Ionicons name={balanceDelta < 0 ? "arrow-up-outline" : "arrow-down-outline"} size={11} color={heroInk()} />
                <Text style={styles.deltaText}>
                  {balanceDelta > 0 ? "+" : "−"}
                  {Math.abs(balanceDelta).toLocaleString()}
                </Text>
              </View>
            ) : null}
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

        {/* --- WALLET ADDRESS ---------------------------------------------- */}
        <View style={styles.addressCard}>
          <View style={styles.linkWell}><Ionicons name="link-outline" size={23} color={WALLET_CYAN} /></View>
          <View style={{ flex: 1, minWidth: 0 }}><Text style={styles.addressLabel}>Wallet Address</Text><Text numberOfLines={1} style={styles.addressValue}>{address?.replaceAll("-", " · ") ?? "Loading address…"}</Text></View>
          <Pressable onPress={() => void copyAddress()} disabled={!address} style={styles.smallCopy} accessibilityRole="button" accessibilityLabel="Copy wallet address"><Text style={styles.smallCopyText}>{copied ? "Copied" : "Copy Address"}</Text></Pressable>
          <Pressable onPress={() => { vibrate("tap"); setTransferOpen(true); }} disabled={!address} style={[styles.miniTransfer, !address && styles.disabled]} accessibilityRole="button" accessibilityLabel="Transfer coins"><Text style={styles.miniTransferText}>Transfer</Text></Pressable>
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
            <Ionicons name="bag-handle-outline" size={18} color={WALLET_CYAN} />
            <Text style={styles.sectionTitle}>Buy Coins</Text>
            <Text style={styles.provider}>Via Paystack</Text>
          </View>
          <Text style={styles.rateNote}>
            {COIN_PACKAGES.length} packs · every pack is the same rate, so the badge is a shortcut, never a discount.
          </Text>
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
            <View style={styles.historyHead}>
              <View style={styles.historyTitleRow}>
                <Ionicons name="receipt-outline" size={20} color={heroDimInk()} />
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

            <CoinFilterTabs active={historyFilter} onChange={setHistoryFilter} />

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

/** The coin mark a package card wears — Whisper's own coin glyph on the wallet
 *  ramp, sized down. The web store paints the same mark at 44px. */
function CoinMark({ size = 44, glyph = 22 }: { size?: number; glyph?: number }) {
  /* Its own `useStyles` call, like every other component in this file: `styles`
     is made per component, so a module-scope reference here would be a
     ReferenceError the moment a package card rendered — which is what a
     `tsc --noEmit` says at 11pm and a "Cannot find name" is not allowed to
     become a crash report at 8am. */
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.mark, { width: size, height: size, borderRadius: size / 2 }]}>
      <LinearGradient colors={WALLET_ACTION_GRADIENT} start={WALLET_DIAGONAL_START} end={WALLET_DIAGONAL_END} style={StyleSheet.absoluteFill} pointerEvents="none" />
      <CoinsGlyph size={glyph} color={WALLET_ON_GRADIENT} strokeWidth={2.1} />
    </View>
  );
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
        <View style={[styles.packageCard, pkg.popular && styles.popularCard]}>
          <LinearGradient colors={WALLET_RIM_GRADIENT} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.packageRim} />
          {pkg.popular ? (
            <View style={styles.popularBadge}>
              <LinearGradient colors={WALLET_POPULAR_GRADIENT} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
              <Ionicons name="flame" size={10} color={heroInk()} /><Text style={styles.popularText}>MOST POPULAR</Text>
            </View>
          ) : null}
          <CoinMark />
          <Text style={styles.packageName} numberOfLines={1}>{pkg.label}</Text>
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
    header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14 },
    headerButton: { width: 40, height: 40, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: GLASS.tint === "light" ? "rgba(117,70,207,0.10)" : "rgba(183,160,255,0.10)" },
    headerBackButton: { borderRadius: 20 },
    headerTitle: { flexShrink: 1, color: walletInk(), fontSize: 20, fontWeight: "700", letterSpacing: -.3 },

    page: { paddingHorizontal: 16, paddingTop: 16, width: "100%", maxWidth: 460, alignSelf: "center" }, // web: px-4 py-4

    /* --- HERO --- */
    heroCard: { borderRadius: 32, overflow: "hidden", padding: 26, backgroundColor: WALLET_HERO_BASE_GRADIENT[0] },
    eyebrowRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
    eyebrowPill: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 12, paddingVertical: 3, borderRadius: 99, borderWidth: 1, borderColor: heroLine(), backgroundColor: heroFill() },
    eyebrowText: { color: heroSoftInk(), fontSize: 11, fontWeight: "700", letterSpacing: .5, textTransform: "uppercase" },

    /* The web `.coins-balance-figure`: everything on the vertical axis, centred.
       No side medallion — the number is the only thing on this card with a
       shimmer, because the number is what the card is for. */
    balanceFigure: { alignItems: "center", marginTop: 20, marginBottom: 4, gap: 2 },
    balanceStage: { alignSelf: "stretch", overflow: "hidden" },
    balanceLabel: { color: heroSoftInk(), fontSize: 11, letterSpacing: 1, textTransform: "uppercase" },
    balanceValue: { color: heroInk(), fontSize: 44, lineHeight: 54, fontWeight: "800", letterSpacing: -1.6, fontVariant: ["tabular-nums"] }, // .stat-value
    balanceUnit: { color: heroDimInk(), fontSize: 12, letterSpacing: 1.6, textTransform: "uppercase", fontWeight: "700" },
    delta: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 8, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 99, borderWidth: 1, borderColor: "rgba(34,197,94,0.34)", backgroundColor: "rgba(34,197,94,0.18)" },
    deltaOut: { borderColor: "rgba(236,72,153,0.32)", backgroundColor: "rgba(236,72,153,0.16)" },
    deltaText: { color: heroInk(), fontSize: 11, fontWeight: "800", fontVariant: ["tabular-nums"] },

    /* --- WALLET ADDRESS --- */
    addressCard: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 20, backgroundColor: GLASS.tint === "light" ? "#fff" : "#211b34", paddingVertical: 14, paddingHorizontal: 16, marginTop: 16, borderWidth: 1, borderColor: accentLine() },
    linkWell: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: accentWash() },
    addressLabel: { color: walletMuted(), textTransform: "uppercase", fontSize: 10, letterSpacing: 1 },
    addressValue: { color: walletInk(), fontSize: 13, fontWeight: "700", marginTop: 2 },
    smallCopy: { minHeight: 44, paddingHorizontal: 12, justifyContent: "center", borderRadius: 12, borderWidth: 1, borderColor: accentLine(), backgroundColor: accentWash(true) },
    smallCopyText: { color: walletInk(), fontSize: 12, fontWeight: "700" },
    miniTransfer: { minHeight: 44, paddingHorizontal: 12, justifyContent: "center", borderRadius: 12, overflow: "hidden", backgroundColor: "rgba(41,181,213,0.16)" },
    miniTransferText: { color: WALLET_CYAN, fontSize: 12, fontWeight: "800" },
    pressed: { opacity: 0.85 },
    disabled: { opacity: 0.5 },

    /* --- SECTIONS --- */
    sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 7, marginBottom: 8 },
    sectionTitle: { color: walletInk(), fontSize: 18, lineHeight: 27, fontWeight: "700", letterSpacing: -0.2 }, // .section-title
    provider: { marginLeft: "auto", color: WALLET_CYAN, fontSize: 12, fontWeight: "600" },
    rateNote: { color: walletMuted(), fontSize: 11.5, lineHeight: 17, marginBottom: 12 },

    /* --- BUY COINS --- */
    buySection: { marginTop: 24 },
    /* Two columns of the same width the web grid gives them — `repeat(2,
       minmax(0,1fr))` with a 14px gap in a 428px content box. RN has no
       `minmax`, so the percentage is the arithmetic, done once. */
    packageList: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 14 },
    packageCell: { width: "48.3%" },
    /* The ring: a gradient plate with the card inset 1.5px on top of it. When the
       card is unselected the plate is the hairline colour, so there is one
       mechanism for both states instead of a second border style. */
    packageShell: { flex: 1, borderRadius: 27.5, overflow: "hidden", padding: 1.5, backgroundColor: "rgba(255,255,255,0.07)" },
    packageShellChosen: { transform: [{ translateY: -2 }] },
    packageShellPressed: { opacity: 0.94 },
    /* `.coins-package.is-popular` on web lifts the border to the accent at 27% —
       the same `accentLine()` the address card and the chips already use, so
       "popular" is one accent, not a second palette. */
    popularShell: { backgroundColor: accentLine() },
    packageCard: { borderRadius: 26, overflow: "hidden", borderWidth: 0, borderColor: "transparent", backgroundColor: GLASS.tint === "light" ? "#fff" : "#211b34", paddingHorizontal: 16, paddingTop: 22, paddingBottom: 18, alignItems: "center", flex: 1 },
    packageRim: { position: "absolute", left: 0, right: 0, top: 0, height: 3 },
    popularBadge: { position: "absolute", top: 12, right: 0, flexDirection: "row", alignItems: "center", gap: 3, overflow: "hidden", borderTopLeftRadius: 12, borderBottomLeftRadius: 12, paddingHorizontal: 7, paddingVertical: 3 },
    popularCard: { backgroundColor: GLASS.tint === "light" ? "#f8f5ff" : "#25213b" },
    popularText: { color: heroInk(), fontSize: 8, fontWeight: "800", letterSpacing: .5 },
    mark: { alignItems: "center", justifyContent: "center", overflow: "hidden", marginTop: 2 },
    packageName: { color: walletMuted(), fontSize: 11, fontWeight: "800", letterSpacing: .7, textTransform: "uppercase", marginTop: 10 },
    packageAmount: { color: walletInk(), fontSize: 30, lineHeight: 33, fontWeight: "800", letterSpacing: -.7, marginTop: 4 }, // .stat-value
    packageUnit: { color: walletMuted(), fontSize: 11, marginTop: 3 }, // text-sm text-gray-300
    packageBonus: { color: WALLET_CYAN, fontSize: 10.5, fontWeight: "800", marginTop: 8, fontVariant: ["tabular-nums"] },
    packagePrice: { color: walletInk(), fontSize: 15, lineHeight: 22, fontWeight: "700", marginTop: 8 }, // .coins-price
    packagePriceLoader: { marginTop: 8, height: 22 },
    buyDisabled: { opacity: 0.6 }, // web: disabled:opacity-60
    buyButtonWrap: { alignSelf: "stretch", marginTop: 12 },
    buyButton: { borderRadius: 13, overflow: "hidden", alignItems: "center", justifyContent: "center", minHeight: 44 }, // web: rounded-2xl px-4 py-3
    buyText: { color: heroInk(), fontSize: 14, fontWeight: "700" },
    chargeNote: { color: walletMuted(), fontSize: 11, lineHeight: 16, textAlign: "center", marginTop: 12 },

    /* --- WALLET HISTORY --- */
    historySection: { marginTop: 20 },
    historyCard: { padding: 0 },
    historyHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 12 },
    historyTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    historyTitle: { color: walletInk(), fontSize: 18, fontWeight: "700" },
    historyHeadActions: { flexDirection: "row", alignItems: "center", gap: 10, flexShrink: 0 },
    historyCount: { color: walletMuted(), fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
    viewAll: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, borderWidth: 1, borderColor: accentLine(), backgroundColor: accentWash(true) },
    viewAllText: { color: walletInk(), fontSize: 11.5, fontWeight: "700" },
    historyRows: { gap: 12, marginTop: 14 },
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
