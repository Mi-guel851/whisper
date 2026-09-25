import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  Easing,
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { CoinReceiptSheet, type CoinReceipt } from "@/components/CoinReceiptSheet";
import { ArrowDownLeftGlyph, ArrowUpRightGlyph, CoinsGlyph } from "@/components/CoinsGlyph";
import { ConfirmSheet } from "@/components/Sheet";
import { Screen } from "@/components/Screen";
import { TransferCoinsSheet } from "@/components/TransferCoinsSheet";
import { Shimmer } from "@/components/ui/Shimmer";
import { WhisperCoinIcon } from "@/components/WhisperCoinIcon";
import { BLUR_METHOD } from "@/lib/blur";
import {
  COIN_PACKAGES,
  ensureWallet,
  fetchTransactions,
  fetchTransferReceipt,
  fetchWallet,
  isTransferTransaction,
  maskAddress,
  receiptFromTransaction,
  walletAddressGroups,
  type CoinPackage,
  type WalletReceipt,
} from "@/lib/coins";
import { formatCoins } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { describeOutcome, useCoinPricing, useCoinPurchase } from "@/lib/paystack";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, SPRINGS, useStyles } from "@/lib/theme";
import type { CoinTransaction, Wallet } from "@/lib/types";

/**
 * WHISPER NATIVE — Coin Store
 *
 * Pixel port of the web /premium page (app/premium/page.tsx), so the wallet
 * reads exactly the same on both apps:
 *
 *   back chip → PREMIUM WALLET eyebrow → "Whisper Coins" hero with the brand
 *   coin and the floating balance card → the wallet-address card with
 *   Copy address / Transfer coins → the Buy Coins package grid with the
 *   MOST POPULAR badge → Wallet History with per-type icon wells and
 *   Show more / Show less pagination.
 *
 * Accent marks the web hardcodes (the yellow Coins glyph, the purple eyebrow,
 * the cyan→purple Buy gradient) keep their exact web hexes; body ink stays on
 * theme tokens so the page still reads in the light theme.
 */

/* Web premium/page.tsx: rows fetched per round trip (FETCH_SIZE) vs rows
   revealed per Show more tap (HISTORY_PAGE_SIZE). */
const FETCH_SIZE = 20;
const HISTORY_PAGE_SIZE = 4;

/** Fixed web identity marks from /premium. */
const COIN_YELLOW = "#FEF08A"; // lucide Coins, text-yellow-200
const EYEBROW_PURPLE = "#D8B4FE"; // text-purple-300
const BALANCE_LABEL = "rgba(254,243,199,0.8)"; // text-yellow-100/80
/* The coins screen used to carry its own cyan→purple ramps (a `MOST POPULAR`
   ribbon in cyan→purple-400, a buy button in cyan→purple-300→purple-600).
   Under one brand both read the app's ramp — the same `GRADIENT_COLORS` every
   other button here and `.premium-button-primary` on the site use, so buying
   coins and sending a whisper are the same colour at the same angle. Read at
   render, never hoisted to a module const: `applyPalette` rebinds the palette
   when the theme flips. */
const EYEBROW_PURPLE_RIM = "rgba(192,132,252,0.3)"; // border-purple-400/30
const EYEBROW_PURPLE_BG = "rgba(192,132,252,0.1)"; // bg-purple-400/10
/* The Buy button's own ramp — `from-cyan-400 via-purple-300 to-purple-600`,
   left to right, with black ink. It is deliberately not the brand ramp: the
   site buys coins in cyan and sends whispers in purple. */
const BUY_GRADIENT: [string, string, string] = ["#22D3EE", "#D8B4FE", "#9333EA"];
/* `MOST POPULAR`: `from-cyan-400 to-purple-400`, left to right, black ink. */
const POPULAR_GRADIENT: [string, string] = ["#22D3EE", "#A855F7"];

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

/** Credit/debit amount ink — web emerald-300 / pink-300 on the dark card. */
function amountInk(credit: boolean): string {
  if (GLASS.tint === "light") return credit ? "#059669" : "#DB2777";
  return credit ? "#6EE7B7" : "#F9A8D4";
}

function creditWell(): string {
  return GLASS.tint === "light" ? "rgba(18,161,80,0.14)" : "rgba(34,197,94,0.14)";
}

function debitWell(): string {
  return GLASS.tint === "light" ? "rgba(211,61,146,0.14)" : "rgba(236,72,153,0.14)";
}

function sectionAccent(): string {
  return GLASS.tint === "light" ? "#6D3FE0" : "#D8B4FE";
}

export default function CoinsScreen() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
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
        // The web's exact words and emoji for a settled purchase.
        showToast(`🎉 ${formatCoins(pkg.coins)} Whisper Coins added to your wallet!`, { variant: "success" });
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
    await Clipboard.setStringAsync(address);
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
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)/feed");
  };

  const visible = transactions.slice(0, visibleCount);
  const expanded = visibleCount > HISTORY_PAGE_SIZE;
  const canExpand = hasMore || transactions.length > visibleCount;
  const showMoreButton = canExpand || expanded;

  const address = wallet?.wallet_address ?? null;

  return (
    <Screen padded={false} edges={["top", "left", "right"]}>
      <ScrollView
        contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + 40 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* The web page starts with <BackButton /> — the same ghost chip. */}
        <Pressable onPress={goBack} style={styles.backBtn} hitSlop={10} accessibilityRole="button" accessibilityLabel="Go back">
          <BlurView intensity={40} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.backBlur}>
            <Ionicons name="chevron-back" size={18} color={COLORS.text} />
          </BlurView>
        </Pressable>

        {/* --- HERO: eyebrow, title, subtitle, floating balance card ------- */}
        <Animated.View entering={FadeInDown.springify()} style={styles.heroWrap}>
          <View style={styles.heroCard}>
            <BlurView
              intensity={GLASS.card.intensity}
              tint={GLASS.tint}
              experimentalBlurMethod={BLUR_METHOD}
              style={StyleSheet.absoluteFill}
            />
            <View style={styles.eyebrowPill}>
              <Ionicons name="sparkles" size={14} color={EYEBROW_PURPLE} />
              <Text style={styles.eyebrowText}>Premium Wallet</Text>
            </View>
            <View style={styles.heroTitleRow}>
              <WhisperCoinIcon size={36} />
              <Text style={styles.heroTitle}>Whisper Coins</Text>
            </View>
            <Text style={styles.heroSubtitle}>
              Buy coins for whisper hints, image sends, and one-time inbox chat access from one premium wallet.
            </Text>
            <FloatingBalanceCard balance={wallet?.balance ?? 0} />
          </View>
        </Animated.View>

        {/* --- WALLET ADDRESS ---------------------------------------------- */}
        <Animated.View entering={FadeInDown.delay(60).springify()} style={styles.section}>
          <View style={styles.addressCard}>
            <BlurView
              intensity={GLASS.card.intensity}
              tint={GLASS.tint}
              experimentalBlurMethod={BLUR_METHOD}
              style={StyleSheet.absoluteFill}
            />
            <View style={[styles.eyebrowPill, styles.eyebrowCyan]}>
              <Ionicons name="wallet-outline" size={13} color="#A5F3FC" />
              <Text style={[styles.eyebrowText, { color: "#A5F3FC", letterSpacing: 2.42 }]}>Wallet Address</Text>
            </View>
            <Text style={styles.addressBody}>Share this to receive Whisper Coins from anyone in the app.</Text>

            <View style={styles.addressBox}>
              {!address ? (
                <View style={styles.addressShimmer}>
                  <Shimmer width={88} height={20} borderRadius={6} />
                  {[0, 1, 2, 3].map((item) => (
                    <Shimmer key={item} width={44} height={20} borderRadius={6} />
                  ))}
                </View>
              ) : (
                <View style={styles.addressRow}>
                  <Text style={styles.addressPrefix}>WHISPERS</Text>
                  {walletAddressGroups(address).map((group, index) => (
                    <View key={index} style={styles.addressChunk}>
                      <Text style={styles.addressDash}>-</Text>
                      <Text style={styles.addressGroup}>{group}</Text>
                    </View>
                  ))}
                </View>
              )}
            </View>

            <View style={styles.addressActions}>
              <Pressable
                onPress={() => void copyAddress()}
                disabled={!address}
                style={({ pressed }) => [styles.copyButton, pressed && styles.pressed, !address && styles.disabled]}
                accessibilityRole="button"
                accessibilityLabel={copied ? "Address copied" : "Copy wallet address"}
              >
                {copied ? (
                  <>
                    <Ionicons name="checkmark" size={15} color="#34D399" />
                    <Text style={[styles.copyText, { color: "#34D399" }]}>Copied</Text>
                  </>
                ) : (
                  <>
                    <Ionicons name="copy-outline" size={15} color={COLORS.text} />
                    <Text style={styles.copyText}>Copy address</Text>
                  </>
                )}
              </Pressable>

              <Pressable
                onPress={() => {
                  vibrate("tap");
                  setTransferOpen(true);
                }}
                disabled={!address}
                style={({ pressed }) => [styles.transferButton, pressed && styles.pressed, !address && styles.disabled]}
                accessibilityRole="button"
                accessibilityLabel="Transfer coins"
              >
                {/* premium-button-primary: accent-purple → accent-pink, white ink. */}
                <LinearGradient colors={[...GRADIENT_COLORS]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
                <Ionicons name="send-outline" size={15} color="#FFFFFF" />
                <Text style={styles.transferText}>Transfer coins</Text>
              </Pressable>
            </View>

            {address ? (
              <Text style={styles.shortForm}>
                Short form: <Text style={styles.shortMono}>{maskAddress(address)}</Text>
              </Text>
            ) : null}
          </View>
        </Animated.View>

        {/* --- BUY COINS ----------------------------------------------------- */}
        <View style={styles.buySection}>
          <View style={styles.sectionTitleRow}>
            <Ionicons name="diamond-outline" size={24} color={COLORS.cyan} />
            <Text style={styles.sectionTitle}>Buy Coins</Text>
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
            Charged securely via Paystack — your card network converts automatically, so the amount shown is your
            local equivalent.
          </Text>
        </View>

        {/* --- WALLET HISTORY ----------------------------------------------- */}
        <View style={styles.historySection}>
          <View style={styles.historyCard}>
            <BlurView
              intensity={GLASS.card.intensity}
              tint={GLASS.tint}
              experimentalBlurMethod={BLUR_METHOD}
              style={StyleSheet.absoluteFill}
            />
            <View style={styles.historyHead}>
              <View style={styles.historyTitleRow}>
                <Ionicons name="wallet-outline" size={24} color={sectionAccent()} />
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
                        <ActivityIndicator size="small" color={COLORS.muted} />
                        <Text style={styles.moreText}>Loading…</Text>
                      </>
                    ) : canExpand ? (
                      <>
                        <Text style={styles.moreText}>Show more</Text>
                        <Ionicons name="chevron-down" size={15} color={COLORS.muted} />
                      </>
                    ) : (
                      <>
                        <Text style={styles.moreText}>Show less</Text>
                        <Ionicons
                          name="chevron-down"
                          size={15}
                          color={COLORS.muted}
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

/** The web hero's floating balance card — the same gentle 4s bob. */
function FloatingBalanceCard({ balance }: { balance: number }) {
  const styles = useStyles(makeStyles);
  const lift = useSharedValue(0);

  useEffect(() => {
    lift.value = withRepeat(withTiming(-8, { duration: 2000, easing: Easing.inOut(Easing.quad) }), -1, true);
  }, [lift]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ translateY: lift.value }] }));

  return (
    <Animated.View style={animatedStyle}>
      <View style={styles.balanceCard}>
        <BlurView
          intensity={GLASS.card.intensity}
          tint={GLASS.tint}
          experimentalBlurMethod={BLUR_METHOD}
          style={StyleSheet.absoluteFill}
        />
        <CoinsGlyph size={56} color={COIN_YELLOW} />
        <Text style={styles.balanceValue}>
          <AnimatedBalance value={balance} />
        </Text>
        <Text style={styles.balanceLabel}>Current balance</Text>
      </View>
    </Animated.View>
  );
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
    <Animated.View entering={FadeInDown.delay(Math.min(index, 4) * 100).springify()}>
      <View style={styles.packageCard}>
        <BlurView
          intensity={GLASS.card.intensity}
          tint={GLASS.tint}
          experimentalBlurMethod={BLUR_METHOD}
          style={StyleSheet.absoluteFill}
        />
        {pkg.popular ? (
          <View style={styles.popularBadge}>
            <LinearGradient colors={[...POPULAR_GRADIENT]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
            <Text style={styles.popularText}>MOST POPULAR</Text>
          </View>
        ) : null}
        <CoinsGlyph size={40} color={COIN_YELLOW} />
        <Text style={styles.packageAmount}>{formatCoins(pkg.coins)}</Text>
        <Text style={styles.packageUnit}>Whisper Coins</Text>
        {/* The web swaps the price for a spinning loader while live FX rates
            are in flight — and disables Buy until they land. */}
        {price === null ? (
          <ActivityIndicator size={16} color={COLORS.cyan} style={styles.packagePriceLoader} />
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
            <LinearGradient colors={[...BUY_GRADIENT]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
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
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.txRow, pressed && styles.txRowPressed]}
      accessibilityRole="button"
      accessibilityLabel={`View receipt for ${tx.description ?? "wallet activity"}`}
      accessibilityState={{ busy: loading }}
    >
      <View style={[styles.txIcon, { backgroundColor: credit ? creditWell() : debitWell() }]}>{typeGlyph(tx.transaction_type, ink)}</View>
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
          <ActivityIndicator size={14} color={COLORS.muted} />
        ) : (
          <Ionicons name="chevron-forward" size={14} color={COLORS.muted} />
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
    page: { paddingHorizontal: 16, paddingTop: 32 }, // web: px-4 py-8
    backBtn: {
      width: 36, // web BackButton: h-9 w-9
      height: 36,
      borderRadius: 18,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.buttonSecondary.border,
      marginBottom: 24, // web BackButton mb-6
    },
    backBlur: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: GLASS.buttonSecondary.bg },

    /* --- HERO --- */
    heroWrap: { marginTop: 0 },
    heroCard: {
      borderRadius: 32, // rounded-[2rem]
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: GLASS.card.bg,
      padding: 24, // p-6
    },
    eyebrowPill: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 4,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: EYEBROW_PURPLE_RIM,
      backgroundColor: EYEBROW_PURPLE_BG,
      marginBottom: 12,
    },
    eyebrowCyan: { borderColor: "rgba(34,211,238,0.25)", backgroundColor: "rgba(34,211,238,0.1)", marginBottom: 0 },
    eyebrowText: { color: EYEBROW_PURPLE, fontSize: 11, lineHeight: 15, fontWeight: "700", letterSpacing: 2.75, textTransform: "uppercase" },
    heroTitleRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    heroTitle: { color: COLORS.text, fontSize: 24, lineHeight: 31, fontWeight: "800", letterSpacing: -0.46 }, // .page-title
    heroSubtitle: { color: COLORS.muted, fontSize: 13, lineHeight: 19, marginTop: 12 },
    balanceCard: {
      marginTop: 24,
      borderRadius: 32,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: GLASS.card.bg,
      padding: 24,
      alignItems: "center",
    },
    balanceValue: { color: COLORS.text, fontSize: 30, lineHeight: 30, fontWeight: "800", letterSpacing: -0.66, marginTop: 12, fontVariant: ["tabular-nums"] }, // .stat-value
    balanceLabel: { color: BALANCE_LABEL, fontSize: 11, lineHeight: 15, fontWeight: "700", letterSpacing: 2.2, textTransform: "uppercase", marginTop: 4 },

    /* --- WALLET ADDRESS --- */
    section: { marginTop: 24 },
    addressCard: {
      borderRadius: 28, // rounded-[1.75rem]
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: GLASS.card.bg,
      padding: 20,
    },
    addressBody: { color: COLORS.textSoft, fontSize: 13, lineHeight: 18, marginTop: 12 },
    addressBox: {
      marginTop: 16,
      borderRadius: 16,
      paddingHorizontal: 12,
      paddingVertical: 12,
      backgroundColor: FILLS[1], // var(--fill-2)
      borderWidth: 1,
      borderColor: GLASS.border,
    },
    addressShimmer: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
    addressRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 6, rowGap: 4 },
    addressPrefix: { color: "#D8B4FE", fontFamily: MONO, fontSize: 13, fontWeight: "600", letterSpacing: 0.65 }, // text-purple-300
    addressChunk: { flexDirection: "row", alignItems: "center", columnGap: 6 },
    addressDash: { color: COLORS.muted, fontFamily: MONO, fontSize: 13, fontWeight: "600" },
    addressGroup: { color: COLORS.text, fontFamily: MONO, fontSize: 13, fontWeight: "600", letterSpacing: 0.65 },
    // Web: `flex-col gap-2.5 sm:flex-row` — stacked full-width on phones.
    addressActions: { flexDirection: "column", gap: 10, marginTop: 16 },
    /* premium-button-secondary: accent-purple wash over the card, accent rim. */
    copyButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 10,
      paddingHorizontal: 20,
      borderRadius: 16, // --radius-lg
      backgroundColor: GLASS.tint === "light" ? "rgba(109,63,224,0.10)" : "rgba(139,92,246,0.12)",
      borderWidth: 1,
      borderColor: GLASS.tint === "light" ? "rgba(109,63,224,0.26)" : "rgba(139,92,246,0.26)",
    },
    copyText: { color: COLORS.text, fontSize: 15, lineHeight: 23, fontWeight: "700" },
    transferButton: {
      overflow: "hidden",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 10,
      paddingHorizontal: 20,
      borderRadius: 16,
    },
    transferText: { color: "#FFFFFF", fontSize: 15, lineHeight: 23, fontWeight: "700" },
    shortForm: { color: COLORS.muted, fontSize: 11, lineHeight: 16, textAlign: "center", marginTop: 12 },
    shortMono: { fontFamily: MONO },
    pressed: { opacity: 0.85 },
    disabled: { opacity: 0.5 },

    /* --- BUY COINS --- */
    buySection: { marginTop: 32 },
    sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 16 },
    sectionTitle: { color: COLORS.text, fontSize: 18, lineHeight: 27, fontWeight: "700", letterSpacing: -0.2 }, // .section-title
    packageList: { gap: 20 },
    packageCard: {
      borderRadius: 24,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: GLASS.card.bg,
      padding: 24,
      alignItems: "center",
    },
    popularBadge: {
      position: "absolute",
      top: 16,
      right: 16,
      overflow: "hidden",
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 4,
    },
    // `text-black` on the cyan→purple ribbon.
    popularText: { color: "#000000", fontSize: 10, fontWeight: "900" },
    packageAmount: { color: COLORS.text, fontSize: 30, lineHeight: 30, fontWeight: "800", letterSpacing: -0.66, marginTop: 16, fontVariant: ["tabular-nums"] }, // .stat-value
    packageUnit: { color: GLASS.tint === "light" ? COLORS.textSoft : "#D1D5DB", fontSize: 13, lineHeight: 19, marginTop: 2 }, // text-sm text-gray-300
    packagePrice: { color: COLORS.cyan, fontSize: 18, lineHeight: 27, fontWeight: "900", marginTop: 12 }, // text-lg text-cyan-400
    packagePriceLoader: { marginTop: 12, height: 22 },
    buyDisabled: { opacity: 0.6 }, // web: disabled:opacity-60
    buyButtonWrap: { alignSelf: "stretch", marginTop: 20 },
    buyButton: { borderRadius: 16, overflow: "hidden", alignItems: "center", justifyContent: "center", paddingVertical: 12 }, // web: rounded-2xl px-4 py-3
    buyText: { color: "#000000", fontSize: 15, lineHeight: 23, fontWeight: "900" }, // web: text-base font-black text-black
    chargeNote: { color: COLORS.subtle, fontSize: 12, lineHeight: 17, textAlign: "center", marginTop: 12 },

    /* --- WALLET HISTORY --- */
    historySection: { marginTop: 32 },
    historyCard: {
      borderRadius: 24,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: GLASS.card.bg,
      padding: 20,
    },
    historyHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 16 },
    historyTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    historyTitle: { color: COLORS.text, fontSize: 21, fontWeight: "900", letterSpacing: -0.3 },
    historyCount: { color: COLORS.muted, fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
    historyEmpty: { paddingVertical: 24, textAlign: "center", color: COLORS.muted, fontSize: 13 }, // web: text-sm
    historyRows: { gap: 12 },
    txRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 12,
      borderRadius: 16,
      backgroundColor: GLASS.tint === "light" ? "rgba(22,23,44,0.045)" : "rgba(255,255,255,0.05)", // bg-white/[0.05]
    },
    txRowPressed: {
      backgroundColor: GLASS.tint === "light" ? "rgba(22,23,44,0.07)" : "rgba(255,255,255,0.08)", // hover:bg-white/[0.08]
    },
    txIcon: { width: 36, height: 36, borderRadius: 12, alignItems: "center", justifyContent: "center", flexShrink: 0 },
    txCopy: { flex: 1, minWidth: 0 },
    txTitle: { color: COLORS.text, fontSize: 15, lineHeight: 23, fontWeight: "700" }, // web: base-size font-bold
    txDate: { color: COLORS.subtle, fontSize: 12, lineHeight: 17 }, // web: text-xs, no gap above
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
