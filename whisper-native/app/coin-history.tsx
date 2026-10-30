import { FlashList } from "@shopify/flash-list";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CoinReceiptSheet } from "@/components/CoinReceiptSheet";
import { CoinFilterTabs, CoinHistoryEmpty, CoinHistoryRow, filterTransactions } from "@/components/coins/CoinHistoryList";
import { CoinPill } from "@/components/coins/CoinPill";
import { Screen } from "@/components/Screen";
import { scheduleIdleTask, type IdleTaskHandle } from "@/lib/idleTask";
import { HISTORY_FILTERS, ensureWallet, fetchTransactions, fetchWallet, type HistoryFilter } from "@/lib/coins";
import { useWalletReceipts } from "@/lib/coinLedger";
import { vibrate } from "@/lib/haptics";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { GLASS, useStyles } from "@/lib/theme";
import type { CoinTransaction, Wallet } from "@/lib/types";
import { walletCard, accentLine, walletInk, walletMuted } from "@/lib/walletTheme";
import { subscriptionTopic } from "@/lib/realtime";
import { CoinHistorySkeleton } from "@/components/skeleton/presets";

/**
 * THE LEDGER, ON ITS OWN.
 *
 * The coin store keeps a four-row preview because its job is buying; this screen
 * exists because "where did my coins go" is a different question and deserves a
 * full-height list, the filter row, and pull-to-refresh. Same rows, same filter
 * mapping, same receipt path — all imported, nothing re-implemented, so the two
 * surfaces cannot disagree about what a row means.
 *
 * WHY A FLATLIST AND NOT A SCROLLVIEW OF MAPS
 * This list is unbounded: `fetchTransactions` pages 20 rows at a time and a
 * long-time user has hundreds. The store's preview can be a map because it shows
 * four; a history screen that rendered every fetched row into a ScrollView is the
 * version that stutters on a low-end Android after the third page.
 *
 * WHY IT RELOADS ON FOCUS
 * Coins move while you are not looking — a transfer lands, a purchase settles on
 * the web. The store has a realtime channel; a modal route that re-reads on every
 * focus is cheaper than a second subscription for the same answer, and the
 * refresh control covers the "right now" case.
 */
const PAGE = 20;

export default function CoinHistoryScreen() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { userId } = useSession();
  const { showToast } = useToast();
  const [rows, setRows] = useState<CoinTransaction[]>([]);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [offset, setOffset] = useState(0);
  const [endReached, setEndReached] = useState(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);
  const { receipt, receiptLoadingId, open, close } = useWalletReceipts(useCallback((message: string) => showToast(message, { variant: "error" }), [showToast]));

  const load = useCallback(
    async (nextOffset = 0) => {
      if (!userId) return;
      await ensureWallet(userId);
      const [history, balance] = await Promise.all([fetchTransactions(userId, PAGE, nextOffset), fetchWallet(userId)]);
      if (!aliveRef.current) return;
      setWallet(balance);
      setRows((current) => {
        if (nextOffset === 0) return history;
        const seen = new Set(current.map((tx) => tx.id));
        return [...current, ...history.filter((tx) => !seen.has(tx.id))];
      });
      setOffset(nextOffset + history.length);
      setEndReached(history.length < PAGE);
    },
    [userId]
  );

  useEffect(() => {
    setLoading(true);
    const task = scheduleIdleTask(() => {
      load(0).finally(() => {
        if (aliveRef.current) setLoading(false);
      });
    });
    return () => task.cancel();
  }, [load]);

  /* Realtime, but only for the fact that matters here: the row count and the
     balance. A full re-read on every update would fight the user's scroll. */
  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(subscriptionTopic(`wallet-history-${userId}`))
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "coin_transactions", filter: `user_id=eq.${userId}` },
        () => void load(0).catch(() => {})
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, load]);

  const visible = filterTransactions(rows, filter);
  /* The label comes from the same table the tabs render, so a tab and its empty
     state can never describe different things. */
  const filterLabel = HISTORY_FILTERS.find((entry) => entry.id === filter)?.label ?? "All";

  return (
    <Screen padded={false} edges={["top", "left", "right"]} ambient={<View style={[StyleSheet.absoluteFill, styles.canvas]} />}>
      <View style={[styles.page, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 20 }]}>
        <View style={styles.header}>
          <Pressable
            onPress={() => {
              vibrate("tap");
              if (router.canGoBack && router.canGoBack()) router.back();
              else router.replace("/coins");
            }}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <Ionicons name="chevron-back" size={20} color={walletMuted()} />
          </Pressable>
          <View style={styles.titleBlock}>
            <Text style={styles.title}>Wallet History</Text>
            <Text style={styles.subtitle}>{rows.length.toLocaleString()} entries · all times shown on this device</Text>
          </View>
          {/* The pill rides every coin surface, so the answer to "how much do I
              have left after that?" is never a screen away. */}
          <CoinPill balance={wallet?.balance ?? null} loading={wallet === null} onPress={() => router.push("/coins")} hint="Open the coin store" />
        </View>

        <View style={styles.filterRow}>
          <CoinFilterTabs active={filter} onChange={setFilter} />
        </View>

        <FlashList
          estimatedItemSize={68}
          drawDistance={600}
          data={visible}
          keyExtractor={(row) => row.id}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void load(0).finally(() => {
                  if (aliveRef.current) setRefreshing(false);
                });
              }}
            />
          }
          ListEmptyComponent={
            loading ? (
              <CoinHistorySkeleton />
            ) : (
              /* `onShowAll` matters more here than on the store: this screen is
                 reached by a deep link, so a filter left over from a previous
                 visit can greet someone with an empty page and no visible way
                 back to the rows that do exist. */
              <CoinHistoryEmpty
                filtered={rows.length > 0}
                filterLabel={filterLabel}
                onShowAll={filter !== "all" ? () => setFilter("all") : undefined}
              />
            )
          }
          ListFooterComponent={
            !endReached && visible.length > 0 ? (
              <Pressable onPress={() => void load(offset)} style={styles.moreButton} accessibilityRole="button">
                <Text style={styles.moreText}>Load earlier entries</Text>
                <Ionicons name="chevron-down" size={15} color={walletMuted()} />
              </Pressable>
            ) : null
          }
          renderItem={({ item }) => (
            <CoinHistoryRow tx={item} loading={receiptLoadingId === item.id} onPress={() => void open(item)} />
          )}
        />
      </View>

      <CoinReceiptSheet receipt={receipt} onClose={close} />
    </Screen>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    canvas: { backgroundColor: GLASS.tint === "light" ? "#f1edff" : "#100d20" },
    page: { flex: 1, paddingHorizontal: 16, width: "100%", maxWidth: 460, alignSelf: "center" },
    header: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 14 },
    backButton: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: GLASS.tint === "light" ? "rgba(117,70,207,0.10)" : "rgba(183,160,255,0.10)" },
    titleBlock: { flex: 1, minWidth: 0 },
    title: { color: walletInk(), fontSize: 19, fontWeight: "800", letterSpacing: -0.3 },
    subtitle: { color: walletMuted(), fontSize: 11, marginTop: 2 },
    filterRow: { marginBottom: 14 },
    list: { gap: 12 },
    loading: { padding: 24, alignItems: "center" },
    loadingText: { color: walletMuted(), fontSize: 12 },
    moreButton: { marginTop: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 10, borderRadius: 16, borderWidth: 1, borderColor: accentLine(), backgroundColor: walletCard() },
    moreText: { color: walletInk(), fontSize: 13, fontWeight: "700" },
  });
