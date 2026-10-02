import Ionicons from "@expo/vector-icons/Ionicons";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Svg, { Defs, LinearGradient as SvgLinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { CoinReceiptSheet, type CoinReceipt } from "@/components/CoinReceiptSheet";
import { ArrowDownLeftGlyph, ArrowUpRightGlyph, CoinsGlyph } from "@/components/CoinsGlyph";
import { ConfirmSheet } from "@/components/Sheet";
import { Screen } from "@/components/Screen";
import { TransferCoinsSheet } from "@/components/TransferCoinsSheet";
import {
  COIN_PACKAGES,
  ensureWallet,
  fetchTransactions,
  fetchTransferReceipt,
  fetchWallet,
  isTransferTransaction,
  receiptFromTransaction,
  type CoinPackage,
  type WalletReceipt,
} from "@/lib/coins";
import { formatCoins } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { describeOutcome, useCoinPricing, useCoinPurchase } from "@/lib/paystack";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { COLORS, FILLS, GLASS, SPRINGS, useStyles } from "@/lib/theme";
import type { CoinTransaction, Wallet } from "@/lib/types";

// Reference wallet layout; live balance, payment and receipt flows are preserved.
const FETCH_SIZE = 20;
const HISTORY_PAGE_SIZE = 4;

/* These are the coin-store gradients from app/premium/coins.css. Keep them
   local to this screen: the general app ramp is intentionally a different
   brand treatment, while the wallet follows the web store's cyan → violet ink. */
const WALLET_ACTION_GRADIENT = ["#21c6df", "#a14ff4"] as const;
const WALLET_RIM_GRADIENT = ["#24c9df", "#aa59ef"] as const;
const WALLET_POPULAR_GRADIENT = ["#2ec5df", "#a353ef"] as const;
const WALLET_DIAGONAL_START = { x: 0, y: 1 };
const WALLET_DIAGONAL_END = { x: 1, y: 0 };
const WALLET_HORIZONTAL_START = { x: 0, y: 0.5 };
const WALLET_HORIZONTAL_END = { x: 1, y: 0.5 };
const WALLET_CYAN = "#29b5d5";

function walletInk(): string {
  return GLASS.tint === "light" ? "#191427" : "#f7f4ff";
}

function walletMuted(): string {
  return GLASS.tint === "light" ? "#70677f" : "#b6adc9";
}

/** Credit/debit amount ink — the web store's `.coins-credit` / `.coins-debit`. */
function amountInk(credit: boolean): string {
  return credit ? "#159b6c" : "#e15063";
}

function creditWell(): string {
  return GLASS.tint === "light" ? "rgba(18,161,80,0.14)" : "rgba(34,197,94,0.14)";
}

function debitWell(): string {
  return GLASS.tint === "light" ? "rgba(211,61,146,0.14)" : "rgba(236,72,153,0.14)";
}

function sectionAccent(): string {
  return GLASS.tint === "light" ? "#7546cf" : "#b7a0ff";
}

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
          <Stop offset="0%" stopColor="#240c46" />
          <Stop offset="65%" stopColor="#29134e" />
          <Stop offset="100%" stopColor="#0b203e" />
        </SvgLinearGradient>
        <RadialGradient id="wallet-hero-violet" cx="83%" cy="24%" fx="83%" fy="24%" rx="40%" ry="36.5%">
          <Stop offset="0%" stopColor="#6330a5" stopOpacity={1} />
          <Stop offset="100%" stopColor="#6330a5" stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="wallet-hero-slate" cx="12%" cy="95%" fx="12%" fy="95%" rx="33.5%" ry="36%">
          <Stop offset="0%" stopColor="#334d87" stopOpacity={1} />
          <Stop offset="100%" stopColor="#334d87" stopOpacity={0} />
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
  const [buying, setBuying] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [cancelNotice, setCancelNotice] = useState(false);
  const [receipt, setReceipt] = useState<CoinReceipt | null>(null);
  /* Which row is waiting on `get_transfer_receipt`. Only the transfer path can
     be slow — every other receipt is built from a row already in memory — and
     without this a tapped transfer row gave no feedback at all. */
  const [receiptLoadingId, setReceiptLoadingId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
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

  /**
   * Opens the receipt for any history row — the web's two paths:
   *
   *   - A **transfer** has a counterparty, a fee and a server-issued reference,
   *     and the two masked wallet addresses on it are only ever produced by
   *     the database. `get_transfer_receipt` is the sole source for those, so
   *     a transfer costs one round trip (and the row spins while it flies).
   *   - **Everything else** — a purchase, a spend, a refund, a streak reward,
   *     an admin grant — is a settled single-sided fact whose ledger row
   *     already holds every field the receipt shows, so it is built locally
   *     and opens in the same frame as the tap.
   */
  const openReceipt = useCallback(
    async (tx: CoinTransaction) => {
      if (!isTransferTransaction(tx)) {
        setReceipt(toSheetReceipt(receiptFromTransaction(tx)));
        return;
      }

      if (receiptLoadingId) return;
      setReceiptLoadingId(tx.id);
      try {
        const fetched = await fetchTransferReceipt(tx.reference as string);
        if (!fetched) {
          showToast("Couldn't open that receipt.", { variant: "error" });
          return;
        }
        setReceipt(toSheetReceipt(fetched));
      } finally {
        setReceiptLoadingId(null);
      }
    },
    [receiptLoadingId, showToast]
  );

  /**
   * Hands the transfer to the database and shows whatever receipt comes back —
   * the web page's `handleTransfer`. Every rule (address validity, self-
   * transfer, amount, balance) is enforced inside `transfer_whisper_coins`,
   * which settles both balances in one transaction under row locks; a thrown
   * error means nothing was committed and no coins moved.
   */
  const handleTransfer = useCallback(
    async ({ address, amount, idempotencyKey }: { address: string; amount: number; idempotencyKey: string }) => {
      const failedTransportReceipt = (reason: string): CoinReceipt => ({
        status: "failed",
        reference: "—",
        amount,
        hasFee: true,
        fee: 0,
        detail: null,
        createdAt: new Date().toISOString(),
        failureReason: reason,
      });

      try {
        const { data, error } = await supabase.rpc("transfer_whisper_coins", {
          recipient_address: address,
          coin_amount: amount,
          idempotency_key: idempotencyKey,
        });

        if (error) {
          // A thrown exception means nothing was committed — no coins moved.
          setTransferOpen(false);
          setReceipt(failedTransportReceipt("We couldn't reach the wallet service. No coins have left your balance."));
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
        }

        // Pull the new ledger rows either way; a failed attempt leaves the
        // balance alone but the refresh keeps history authoritative.
        setVisibleCount(HISTORY_PAGE_SIZE);
        await load().catch(() => {});
      } catch {
        setTransferOpen(false);
        setReceipt(failedTransportReceipt("Something went wrong. No coins have left your balance."));
      }
    },
    [load]
  );

  const goBack = () => {
    if (router.canGoBack && router.canGoBack()) router.back();
    else router.replace("/(tabs)/feed");
  };

  const visible = transactions.slice(0, visibleCount);
  const expanded = visibleCount > HISTORY_PAGE_SIZE;
  const canExpand = hasMore || transactions.length > visibleCount;
  const showMoreButton = canExpand || expanded;

  const address = wallet?.wallet_address ?? null;

  return (
    <Screen padded={false} edges={["top", "left", "right"]} ambient={<View style={[StyleSheet.absoluteFill, styles.canvas]} />}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + 40 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Pressable onPress={goBack} style={[styles.headerButton, styles.headerBackButton]} accessibilityRole="button" accessibilityLabel="Go back"><Ionicons name="chevron-back" size={20} color={walletMuted()} /></Pressable>
          <Text style={styles.headerTitle}>Whisper Coins</Text>
          <Pressable onPress={() => scrollRef.current?.scrollTo({ y: historyY.current, animated: true })} style={styles.headerButton} accessibilityRole="button" accessibilityLabel="View wallet history"><Ionicons name="receipt-outline" size={20} color={sectionAccent()} /></Pressable>
        </View>
        <View style={styles.heroCard}>
          <WalletHeroBackground />
          <View style={styles.eyebrowPill}><Ionicons name="sparkles" size={12} color="#e0d2ef" /><Text style={styles.eyebrowText}>Premium Wallet</Text></View>
          <View style={styles.balanceRow}>
            <View style={{ flex: 1, minWidth: 0 }}><Text style={styles.balanceLabel}>Current balance</Text><Text style={styles.balanceValue} adjustsFontSizeToFit numberOfLines={1}><AnimatedBalance value={wallet?.balance ?? 0} /></Text><Text style={styles.balanceUnit}>Whisper Coins</Text></View>
            <GoldCoin size={72} />
          </View>
          <View style={styles.addressActions}>
            <Pressable onPress={() => void copyAddress()} disabled={!address} accessibilityRole="button" accessibilityLabel="Copy wallet address" style={[styles.copyButton, !address && styles.disabled]}><Ionicons name={copied ? "checkmark" : "copy-outline"} size={15} color="#eee8ff" /><Text style={styles.copyText}>{copied ? "Copied" : "Copy Address"}</Text></Pressable>
            <Pressable onPress={() => { vibrate("tap"); setTransferOpen(true); }} disabled={!address} accessibilityRole="button" accessibilityLabel="Transfer coins" style={[styles.transferButton, !address && styles.disabled]}><LinearGradient colors={WALLET_ACTION_GRADIENT} start={WALLET_DIAGONAL_START} end={WALLET_DIAGONAL_END} style={StyleSheet.absoluteFill} /><Ionicons name="send-outline" size={15} color="#fff" /><Text style={styles.transferText}>Transfer</Text></Pressable>
          </View>
        </View>
        <View style={styles.addressCard}>
          <View style={styles.linkWell}><Ionicons name="link-outline" size={23} color={sectionAccent()} /></View>
          <View style={{ flex: 1, minWidth: 0 }}><Text style={styles.addressLabel}>Wallet Address</Text><Text numberOfLines={1} style={styles.addressValue}>{address?.replaceAll("-", " · ") ?? "Loading address…"}</Text></View>
          <Pressable onPress={() => void copyAddress()} disabled={!address} style={styles.smallCopy} accessibilityRole="button" accessibilityLabel="Copy wallet address"><Text style={styles.smallCopyText}>{copied ? "Copied" : "Copy"}</Text></Pressable>
        </View>

        {/* --- BUY COINS ----------------------------------------------------- */}
        <View style={styles.buySection}>
          <View style={styles.sectionTitleRow}>
            <Ionicons name="diamond-outline" size={20} color={WALLET_CYAN} />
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
                onBuy={() => void buy(pkg)}
                index={index}
              />
            ))}
          </View>
          <Text style={styles.chargeNote}>
            Paystack checkout shows the payment methods available for this transaction, such as card, bank, bank transfer, USSD or QR. Availability depends on your account and transaction.
          </Text>
        </View>

        {/* --- WALLET HISTORY ----------------------------------------------- */}
        <View style={styles.historySection} onLayout={(event) => { historyY.current = event.nativeEvent.layout.y; }}>
          <View style={styles.historyCard}>
            <View style={styles.historyHead}>
              <View style={styles.historyTitleRow}>
                <Ionicons name="receipt-outline" size={20} color={sectionAccent()} />
                <Text style={styles.historyTitle}>Wallet History</Text>
              </View>
              {transactions.length > 0 ? (
                <Text style={styles.historyCount}>
                  {visible.length} of {transactions.length}
                  {hasMore ? "+" : ""}
                </Text>
              ) : null}
            </View>

            {transactions.length === 0 ? (
              <Text style={styles.historyEmpty}>No transactions yet.</Text>
            ) : (
              <>
                <View style={styles.historyRows}>
                  {visible.map((tx) => (
                    <HistoryRow
                      key={tx.id}
                      tx={tx}
                      loading={receiptLoadingId === tx.id}
                      onPress={() => void openReceipt(tx)}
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

      <TransferCoinsSheet
        visible={transferOpen}
        onClose={() => setTransferOpen(false)}
        balance={wallet?.balance ?? 0}
        ownAddress={address}
        onSubmit={handleTransfer}
      />
      <ConfirmSheet visible={cancelNotice} title="Cancelled" onConfirm={() => setCancelNotice(false)} onCancel={() => setCancelNotice(false)} />
      {/* `onRetry` can only ever surface on a failed *transfer*: the sheet
          renders it behind `!success`, and a ledger-built receipt is always
          completed because the row exists only once the balance moved. */}
      <CoinReceiptSheet
        receipt={receipt}
        onClose={() => setReceipt(null)}
        onRetry={() => {
          setReceipt(null);
          setTransferOpen(true);
        }}
      />
    </Screen>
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

  return <>{display.toLocaleString()}</>;
}

const GOLD_COIN_GRADIENT = ["#ffde46", "#efae00"] as const;

function GoldCoin({ size = 38 }: { size?: number }) {
  return <LinearGradient colors={GOLD_COIN_GRADIENT} style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#f6d454" }}><View style={{ borderWidth: 1, borderColor: "#fff0a0", borderRadius: size / 2, padding: size * .06 }}><Ionicons name="business-outline" size={size * .5} color="#fff3a1" /></View></LinearGradient>;
}

function PackageCard({
  pkg,
  price,
  busy,
  onBuy,
  index,
}: {
  pkg: CoinPackage;
  /** Null while live FX is still loading — the web shows its spinner then. */
  price: string | null;
  busy: boolean;
  onBuy: () => void;
  index: number;
}) {
  const styles = useStyles(makeStyles);
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View style={styles.packageCell} entering={FadeInDown.delay(Math.min(index, 4) * 100).springify()}>
      <View style={[styles.packageCard, pkg.popular && styles.popularCard]}>
        <LinearGradient colors={WALLET_RIM_GRADIENT} start={WALLET_HORIZONTAL_START} end={WALLET_HORIZONTAL_END} style={styles.packageRim} />
        {pkg.popular ? (
          <View style={styles.popularBadge}>
            <LinearGradient colors={WALLET_POPULAR_GRADIENT} start={WALLET_HORIZONTAL_START} end={WALLET_HORIZONTAL_END} style={StyleSheet.absoluteFill} />
            <Ionicons name="flame" size={10} color="#fff" /><Text style={styles.popularText}>POPULAR</Text>
          </View>
        ) : null}
        <GoldCoin />
        <Text style={styles.packageAmount}>{formatCoins(pkg.coins)}</Text>
        <Text style={styles.packageUnit}>COINS</Text>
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
    </Animated.View>
  );
}

/** One icon per `transaction_type`, receipts as the fallback — the web's map. */
function typeGlyph(type: string, color: string): React.ReactNode {
  const size = 16;
  switch (type) {
    case "purchase":
      return <Ionicons name="bag-handle-outline" size={size} color={color} />;
    case "refund":
      return <Ionicons name="arrow-undo-outline" size={size} color={color} />;
    case "transfer_in":
      return <ArrowDownLeftGlyph size={size} color={color} />;
    case "transfer_out":
      return <ArrowUpRightGlyph size={size} color={color} />;
    case "spend":
      return <CoinsGlyph size={size} color={color} strokeWidth={2.2} />;
    case "reward":
      return <Ionicons name="flame-outline" size={size} color={color} />;
    case "grant":
      return <Ionicons name="gift-outline" size={size} color={color} />;
    default:
      return <Ionicons name="receipt-outline" size={size} color={color} />;
  }
}

function HistoryRow({ tx, loading, onPress }: { tx: CoinTransaction; loading: boolean; onPress: () => void }) {
  const styles = useStyles(makeStyles);
  const credit = tx.amount > 0;
  const ink = credit ? COLORS.success : COLORS.pink;
  const detailIcon = /hint/i.test(tx.description ?? "") ? "bulb-outline" : /public.*post|feed/i.test(tx.description ?? "") ? "globe-outline" : null;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.txRow, pressed && styles.txRowPressed]}
      accessibilityRole="button"
      accessibilityLabel={`View receipt for ${tx.description ?? "wallet activity"}`}
      accessibilityState={{ busy: loading }}
    >
      <View style={[styles.txIcon, { backgroundColor: credit ? creditWell() : debitWell() }]}>{detailIcon ? <Ionicons name={detailIcon} size={20} color={ink} /> : typeGlyph(tx.transaction_type, ink)}</View>
      <View style={styles.txCopy}>
        <Text style={styles.txTitle} numberOfLines={1}>
          {tx.description || "Wallet activity"}
        </Text>
        <Text style={styles.txDate} numberOfLines={1}>
          {formatTxDate(tx.created_at)}
        </Text>
      </View>
      <Text style={[styles.txAmount, { color: amountInk(credit) }]}>
        {credit ? "+" : ""}
        {tx.amount.toLocaleString()}
      </Text>
      {/* A fixed-width slot so swapping the chevron for the spinner can't
          shift the amount beside it — the web row's exact reasoning. */}
      <View style={styles.txChevronSlot}>
        {loading ? (
          <ActivityIndicator size={14} color={walletMuted()} />
        ) : (
          <Ionicons name="chevron-forward" size={14} color={walletMuted()} />
        )}
      </View>
    </Pressable>
  );
}

/** Maps the database receipt shape onto the sheet's props, keeping the web
    modal's conditional rows: fee only for transfers, counterparty only when
    the database masked one, "New balance" only for a completed send. */
function toSheetReceipt(receipt: WalletReceipt): CoinReceipt {
  const incoming = receipt.direction === "in";
  return {
    status: receipt.status,
    amount: receipt.amount,
    typeLabel: receipt.type_label || "Coin Transfer",
    detail: receipt.detail ?? null,
    createdAt: receipt.created_at,
    reference: receipt.reference,
    direction: receipt.direction,
    hasFee: receipt.has_fee !== false,
    fee: receipt.fee,
    senderAddress: receipt.sender_address,
    recipientAddress: receipt.recipient_address,
    failureReason: receipt.failure_reason,
    newBalance:
      typeof receipt.balance === "number" && receipt.status === "completed" && !incoming
        ? receipt.balance
        : undefined,
  };
}

/** The web row renders `new Date(tx.created_at).toLocaleString()`. */
function formatTxDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString();
}

const makeStyles = () =>
  StyleSheet.create({
    canvas: { backgroundColor: GLASS.tint === "light" ? "#f1edff" : "#100d20" },
    header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14 },
    headerButton: { width: 40, height: 40, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: GLASS.tint === "light" ? "rgba(117,70,207,0.10)" : "rgba(183,160,255,0.10)" },
    headerBackButton: { borderRadius: 20 },
    headerTitle: { color: walletInk(), fontSize: 20, fontWeight: "700", letterSpacing: -.3 },
    balanceRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 18, marginBottom: 22 },
    balanceUnit: { color: "#c4b5d6", fontSize: 13, marginTop: 3 },
    linkWell: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: GLASS.tint === "light" ? "rgba(117,70,207,0.12)" : "rgba(183,160,255,0.12)" },
    addressLabel: { color: walletMuted(), textTransform: "uppercase", fontSize: 10, letterSpacing: 1 },
    addressValue: { color: walletInk(), fontSize: 13, fontWeight: "700", marginTop: 2 },
    smallCopy: { minHeight: 44, paddingHorizontal: 12, justifyContent: "center", borderRadius: 12, borderWidth: 1, borderColor: "rgba(172,135,230,0.29)", backgroundColor: GLASS.tint === "light" ? "rgba(117,70,207,0.09)" : "rgba(183,160,255,0.09)" },
    smallCopyText: { color: sectionAccent(), fontSize: 12, fontWeight: "700" },
    provider: { marginLeft: "auto", color: sectionAccent(), fontSize: 12, fontWeight: "600" },
    popularCard: { backgroundColor: GLASS.tint === "light" ? "#f8f5ff" : "#25213b", borderColor: "#b899f044" },
    packageCell: { width: "48.3%" },
    packageRim: { position: "absolute", left: 0, right: 0, top: 0, height: 3 },

    page: { paddingHorizontal: 16, paddingTop: 16, width: "100%", maxWidth: 460, alignSelf: "center" }, // web: px-4 py-4

    /* --- HERO --- */
    heroCard: { borderRadius: 32, overflow: "hidden", padding: 26, backgroundColor: "#240c46" },
    eyebrowPill: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 12, paddingVertical: 3, borderRadius: 99, borderWidth: 1, borderColor: "#ffffff30", backgroundColor: "#ffffff12" },
    eyebrowText: { color: "#e0d2ef", fontSize: 11, fontWeight: "700", letterSpacing: .5, textTransform: "uppercase" },
    balanceValue: { color: "#fff", fontSize: 40, lineHeight: 48, fontWeight: "800", letterSpacing: -1.2, fontVariant: ["tabular-nums"] }, // .stat-value
    balanceLabel: { color: "#cabada", fontSize: 11, letterSpacing: 1, textTransform: "uppercase" },

    /* --- WALLET ADDRESS --- */
    addressCard: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 20, backgroundColor: GLASS.tint === "light" ? "#fff" : "#211b34", paddingVertical: 14, paddingHorizontal: 16, marginTop: 16 },
    // Web: `flex-col gap-2.5 sm:flex-row` — stacked full-width on phones.
    addressActions: { flexDirection: "row", gap: 12 },
    /* premium-button-secondary: accent-purple wash over the card, accent rim. */
    copyButton: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, minHeight: 48, borderRadius: 15, borderWidth: 1, borderColor: "#ffffff30", backgroundColor: "#ffffff16" },
    copyText: { color: "#eee8ff", fontSize: 13, fontWeight: "700" },
    transferButton: { flex: 1, overflow: "hidden", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, minHeight: 48, borderRadius: 15 },
    transferText: { color: "#fff", fontSize: 13, fontWeight: "700" },
    pressed: { opacity: 0.85 },
    disabled: { opacity: 0.5 },

    /* --- BUY COINS --- */
    buySection: { marginTop: 24 },
    sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 7, marginBottom: 14 },
    sectionTitle: { color: walletInk(), fontSize: 18, lineHeight: 27, fontWeight: "700", letterSpacing: -0.2 }, // .section-title
    packageList: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 14 },
    packageCard: { borderRadius: 26, overflow: "hidden", borderWidth: 1, borderColor: GLASS.tint === "light" ? "#ece4f8" : "#af8bde12", backgroundColor: GLASS.tint === "light" ? "#fff" : "#211b34", paddingHorizontal: 16, paddingTop: 22, paddingBottom: 18, alignItems: "center" },
    popularBadge: { position: "absolute", top: 12, right: 0, flexDirection: "row", alignItems: "center", gap: 3, overflow: "hidden", borderTopLeftRadius: 12, borderBottomLeftRadius: 12, paddingHorizontal: 7, paddingVertical: 3 },
    // `text-black` on the cyan→purple ribbon.
    popularText: { color: "#fff", fontSize: 8, fontWeight: "800", letterSpacing: .5 },
    packageAmount: { color: walletInk(), fontSize: 30, lineHeight: 33, fontWeight: "800", letterSpacing: -.7, marginTop: 10 }, // .stat-value
    packageUnit: { color: walletMuted(), fontSize: 11, marginTop: 3 }, // text-sm text-gray-300
    packagePrice: { color: sectionAccent(), fontSize: 15, lineHeight: 22, fontWeight: "700", marginTop: 8 }, // .coins-price
    packagePriceLoader: { marginTop: 8, height: 22 },
    buyDisabled: { opacity: 0.6 }, // web: disabled:opacity-60
    buyButtonWrap: { alignSelf: "stretch", marginTop: 12 },
    buyButton: { borderRadius: 13, overflow: "hidden", alignItems: "center", justifyContent: "center", minHeight: 44 }, // web: rounded-2xl px-4 py-3
    buyText: { color: "#fff", fontSize: 14, fontWeight: "700" },
    chargeNote: { color: walletMuted(), fontSize: 11, lineHeight: 16, textAlign: "center", marginTop: 12 },

    /* --- WALLET HISTORY --- */
    historySection: { marginTop: 20 },
    historyCard: { padding: 0 },
    historyHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 16 },
    historyTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    historyTitle: { color: walletInk(), fontSize: 18, fontWeight: "700" },
    historyCount: { color: walletMuted(), fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
    historyEmpty: { paddingVertical: 24, textAlign: "center", color: walletMuted(), fontSize: 13 }, // web: text-sm
    historyRows: { gap: 12 },
    txRow: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, minHeight: 72, borderRadius: 20, backgroundColor: GLASS.tint === "light" ? "#fff" : "#211b34" },
    txRowPressed: {
      backgroundColor: GLASS.tint === "light" ? "rgba(22,23,44,0.07)" : "rgba(255,255,255,0.08)", // hover:bg-white/[0.08]
    },
    txIcon: { width: 36, height: 36, borderRadius: 12, alignItems: "center", justifyContent: "center", flexShrink: 0 },
    txCopy: { flex: 1, minWidth: 0 },
    txTitle: { color: walletInk(), fontSize: 15, lineHeight: 23, fontWeight: "700" }, // web: base-size font-bold
    txDate: { color: walletMuted(), fontSize: 11, lineHeight: 16 }, // web: text-xs, no gap above
    txAmount: { flexShrink: 0, fontSize: 15, fontWeight: "900", fontVariant: ["tabular-nums"] },
    txChevronSlot: { width: 14, height: 14, alignItems: "center", justifyContent: "center", flexShrink: 0 },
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
