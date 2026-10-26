import Ionicons from "@expo/vector-icons/Ionicons";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { CoinReceiptSheet } from "@/components/CoinReceiptSheet";
import { BubbleStyleShelf } from "@/components/coins/BubbleStyleShelf";
import { CoinActionRail } from "@/components/coins/CoinActionRail";
import {
  CoinFilterTabs,
  CoinHistoryEmpty,
  CoinHistoryHeading,
  CoinHistoryRow,
  filterTransactions,
} from "@/components/coins/CoinHistoryList";
import { CoinPremiumCard } from "@/components/coins/CoinPremiumCard";
import { CoinPill } from "@/components/coins/CoinPill";
import { CoinUnlockGrid } from "@/components/coins/CoinUnlockGrid";
import { FlyingCoins } from "@/components/coins/FlyingCoins";
import { ConfirmSheet, Sheet, SheetRow } from "@/components/Sheet";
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
import { cacheKey, peekCacheSync, writeCache } from "@/lib/offlineCache";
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
  walletCard,
  WALLET_CYAN,
  WALLET_DIAGONAL_END,
  WALLET_DIAGONAL_START,
  WALLET_ON_GRADIENT,
  WALLET_POPULAR_GRADIENT,
  accentLine,
  accentWash,
  cardLine,
  heroFill,
  heroInk,
  heroLine,
  sectionAccent,
  walletInk,
  walletMuted,
} from "@/lib/walletTheme";
import {
  VERIFICATION_COST,
  VERIFICATION_DAYS,
  fetchMyVerificationStatus,
  isLiveExpiry,
  verificationAvailable,
  type VerificationStatus,
} from "@/lib/verification";
import type { CoinTransaction, Wallet } from "@/lib/types";
import { subscriptionTopic } from "@/lib/realtime";

// Reference wallet layout; live balance, payment and receipt flows are preserved.
const FETCH_SIZE = 20;
const HISTORY_PAGE_SIZE = 4;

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
  /* The rail's fourth slot is a small sheet on web — three wallet destinations,
     not a second page. This matches it, and `/coin-history` stays reachable as
     a deep link for the full ledger. */
  const [moreOpen, setMoreOpen] = useState(false);
  const [coinsFlying, setCoinsFlying] = useState(false);
  const [verificationOpen, setVerificationOpen] = useState(false);
  /* Where the buy section starts, so the rail's first tile can scroll to it
     instead of measuring a child. `onLayout` on the section writes it. */
  const buyY = useRef(0);
  const [verification, setVerification] = useState<VerificationStatus | null>(null);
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
    void writeCache(cacheKey("coins:wallet", userId), row);
    void writeCache(cacheKey("coins:history", userId), history);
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
      .channel(subscriptionTopic(`wallet:${userId}`))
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
  /* The same two-part test the web page and the card use: the badge has to be
     granted AND still inside its expiry. An expired sweep must never leave a
     live-looking "Active" in the More sheet. */
  const verifiedNow = Boolean(verification?.verified && isLiveExpiry(verification.latest?.expires_at));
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
        <View
          style={styles.header}
          accessibilityRole="header"
          accessibilityLabel="Whisper Coins"
        >
          <Pressable onPress={goBack} style={[styles.headerButton, styles.headerBackButton]} accessibilityRole="button" accessibilityLabel="Go back"><Ionicons name="chevron-back" size={20} color={walletMuted()} /></Pressable>
          <View style={styles.headerSpacer} />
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

        {/* --- HERO ---------------------------------------------------------
            The hero is the action rail. The headline figure is gone (2026-10-20)
            — the balance lives in the header pill, once, and the bloom that used
            to sit behind the digits went with them. `Premium Wallet` remains the
            region's accessible name, not a visible row. */}
        <View style={styles.heroCard} accessibilityLabel="Premium Wallet">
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
                  setMoreOpen(true);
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
                /* `disabled={busy !== null || ratesLoading}` on web: a second
                   purchase cannot start while the first Paystack sheet is open,
                   so every Buy goes inert, not just the one clicked. */
                anyBusy={buying}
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
          {/* The web's sentence, word for word. A wallet page that explains the
              same charge in two different ways is two products. */}
          <Text style={styles.chargeNote}>
            Charged securely via Paystack — your card network converts automatically.
          </Text>
        </View>

        {/* --- CHAT BUBBLE STYLES ------------------------------------------
            Same slot as `app/premium/page.tsx`: after the packs, before the
            ledger. Coins are bought here and spent here. */}
        <BubbleStyleShelf
          userId={userId ?? null}
          balance={balance}
          onBalanceChange={(next) => setWallet((current) => (current ? { ...current, balance: next } : current))}
          onToast={showToast}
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
      {/* THE RAIL'S FOURTH SLOT — the web's `coins-more` modal, same three
          rows and the same copy. It is a sheet of destinations, not a page:
          two of the three are actions on the wallet you are already looking at,
          and sending someone to a separate history screen to reach "refresh"
          was the one place the two clients disagreed about what "More" means. */}
      <Sheet visible={moreOpen} onClose={() => setMoreOpen(false)} title="Wallet" variant="center">
        <SheetRow
          icon="wallet-outline"
          label="Copy my address"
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
              ? "Active — renew before it lapses."
              : `${VERIFICATION_COST.toLocaleString()} ${COIN_UNIT} · ${VERIFICATION_DAYS} days · human review`
          }
          onPress={() => {
            setMoreOpen(false);
            setVerificationOpen(true);
          }}
          showChevron={false}
        />
      </Sheet>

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
function PackageCard({
  pkg,
  price,
  busy,
  anyBusy,
  chosen,
  onChoose,
  onBuy,
  index,
}: {
  pkg: CoinPackage;
  /** Null while live FX is still loading — the web shows its spinner then. */
  price: string | null;
  busy: boolean;
  /** Any package mid-purchase — locks the whole grid, as the web does. */
  anyBusy: boolean;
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
        <View style={[styles.packageCard, width <= 360 && { padding: 12 }]}>
          <Text style={styles.packageName} numberOfLines={2}>{pkg.label}</Text>
          <View style={styles.packageStatus}>
            {pkg.popular ? (
              <View style={styles.popularBadge}>
                <LinearGradient colors={WALLET_POPULAR_GRADIENT} start={{ x: 0, y: .5 }} end={{ x: 1, y: .5 }} style={StyleSheet.absoluteFill} />
                <Text style={styles.popularText}>Popular</Text>
              </View>
            ) : null}
          </View>
          <Text style={[styles.packageAmount, width <= 360 && { fontSize: 27 }]}>{formatCoins(pkg.coins)}</Text>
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
              disabled={anyBusy || price === null}
              style={({ pressed }) => [styles.buyButton, pressed && styles.pressed, (anyBusy || price === null) && styles.buyDisabled]}
              accessibilityRole="button"
              accessibilityLabel={`Buy ${pkg.coins} Whisper Coins`}
            >
              <LinearGradient colors={WALLET_ACTION_GRADIENT} start={WALLET_DIAGONAL_START} end={WALLET_DIAGONAL_END} style={StyleSheet.absoluteFill} />
              {/* `Processing…` — the web's glyph, not three dots. */}
              <Text style={styles.buyText}>{busy ? "Processing…" : "Buy"}</Text>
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
    miniTransfer: { width: 38, height: 38, flexShrink: 0, borderRadius: 19, alignItems: "center", justifyContent: "center", overflow: "hidden" },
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
    /* `.coins-package { border: 1px solid var(--wallet-card-line) }` — a hairline,
       not `accentLine()`. A grid where all four cards wear a 29% accent rim makes
       the chosen one indistinguishable. */
    packageShell: { flex: 1, borderRadius: 16, overflow: "hidden", padding: 1.5, backgroundColor: cardLine() },
    /* `.coins-package.is-selected { border-color: transparent; box-shadow: 0 8px
       26px var(--wallet-glow) }`. The RING is the reproduced half; the glow is
       not, because this app bans view shadows on controls
       (`tests/native-flat-controls.test.mjs`, and `scrubGlow` in lib/theme) — an
       iOS view shadow can silhouette its own contents. Selection is still
       unmistakable: it is the only card with a gradient rim. */
    packageShellChosen: { borderRadius: 16 },
    packageShellPressed: { opacity: 0.94 },
    /* `.coins-package.is-popular` on web lifts the border to the accent — the
       same `accentLine()` the chips use, so "popular" is one accent, not a
       second palette. */
    popularShell: { backgroundColor: accentLine() }, /* color-mix(accent 26%) */
    /* Flat card, single ink, one accent: a small label, a bold figure, a price,
       then a full-width gradient CTA. `flex: 1` plus the equal-height row in
       `packageList` keeps every card in the grid the same height. */
    packageCard: { borderRadius: 14.5, overflow: "hidden", backgroundColor: walletCard(), padding: 14, gap: 6, alignItems: "center", flex: 1 },
    packageStatus: { minHeight: 18, justifyContent: "center" },
    popularBadge: { alignSelf: "center", overflow: "hidden", borderRadius: 99, paddingHorizontal: 8, paddingVertical: 2 },
    popularText: { color: heroInk(), fontSize: 8, lineHeight: 12, fontWeight: "800", letterSpacing: .6, textTransform: "uppercase" },
    packageName: { color: walletMuted(), fontSize: 10.5, lineHeight: 14, minHeight: 28, fontWeight: "700", textAlign: "center", textTransform: "uppercase", letterSpacing: .7 },
    packageAmount: { color: walletInk(), fontSize: 30, lineHeight: 34, fontWeight: "800", letterSpacing: -.9, fontVariant: ["tabular-nums"] },
    packageUnit: { color: walletMuted(), fontSize: 9.5, lineHeight: 13, letterSpacing: .8, textTransform: "uppercase" },
    packageBonus: { color: walletMuted(), fontSize: 10, lineHeight: 14, marginTop: 2, fontWeight: "600", fontVariant: ["tabular-nums"] },
    /* `.coins-price { color: var(--wallet-ink) }` — the price is body ink, not
       the accent. The accent belongs to the Buy button directly under it. */
    packagePrice: { color: walletInk(), fontSize: 14, lineHeight: 20, marginTop: 2, minHeight: 20, fontWeight: "700", fontVariant: ["tabular-nums"] },
    packagePriceLoader: { height: 20 },
    buyDisabled: { opacity: 0.6 }, // web: disabled:opacity-60
    buyButtonWrap: { alignSelf: "stretch", marginTop: 6 },
    /* `.coins-buy-button { min-height: 40px; height: 40px; border-radius: 12px }`;
       the web's `0 5px 14px` glow is not reproduced — native controls are flat
       by policy, see `native-flat-controls`. */
    buyButton: { borderRadius: 12, overflow: "hidden", alignItems: "center", justifyContent: "center", minHeight: 40 },
    buyText: { color: heroInk(), fontSize: 13, fontWeight: "700" },
    chargeNote: { color: walletMuted(), fontSize: 11, lineHeight: 16, textAlign: "center", marginTop: 14 },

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
