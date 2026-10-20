import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { ArrowDownLeftGlyph, ArrowUpRightGlyph, CoinsGlyph } from "@/components/CoinsGlyph";
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { HISTORY_FILTERS, transactionMatchesFilter, type HistoryFilter } from "@/lib/coins";
import { formatCoins } from "@/lib/format";
import { SPRINGS, useStyles } from "@/lib/theme";
import type { CoinTransaction } from "@/lib/types";
import {
  WALLET_ACTION_GRADIENT,
  WALLET_CARD,
  WALLET_CYAN,
  WALLET_DIAGONAL_END,
  WALLET_DIAGONAL_START,
  WALLET_ON_GRADIENT,
  accentLine,
  amountInk,
  cardHover,
  creditWell,
  debitWell,
  walletInk,
  walletMuted,
} from "@/lib/walletTheme";

/**
 * THE LEDGER — rows, filter tabs and the empty state, in one module.
 *
 * Both surfaces that show coin history (the store's section and
 * `app/coin-history.tsx`) render through here, because a ledger that filters
 * differently on two screens of one app is a ledger people do not trust.
 *
 * ROW ANATOMY — icon, description, signed amount, chevron
 * Straight from the reference: the direction is legible before a single word is
 * read, because the glyph and the sign are the same fact painted twice (colour +
 * arrow). Amount ink is `amountInk()`, the wallet's credit/debit pair, mixed
 * with the card colour on web and resolved here.
 *
 * WHY THE FILTER LIVES IN `lib/coins.ts`
 * `transactionMatchesFilter` is the mapping from a database `transaction_type`
 * to a bucket. The store, the history route and the web `TransactionHistory` all
 * need the same answer; the UI cannot own it.
 */
export function CoinHistoryRow({
  tx,
  loading = false,
  onPress,
}: {
  tx: CoinTransaction;
  loading?: boolean;
  onPress: () => void;
}) {
  const styles = useStyles(makeStyles);
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const credit = tx.amount > 0;
  const ink = credit ? amountInk(true) : amountInk(false);
  const detailIcon = /hint/i.test(tx.description ?? "")
    ? "bulb-outline"
    : /public.*post|feed/i.test(tx.description ?? "")
      ? "globe-outline"
      : null;

  return (
    <Animated.View
      entering={reduced ? undefined : FadeIn.duration(220)}
      style={[styles.rowShell, animatedStyle]}
    >
      <Pressable
        onPress={onPress}
        onPressIn={() => {
          if (!reduced) scale.value = withSpring(0.985, SPRINGS.snappy);
        }}
        onPressOut={() => {
          scale.value = withSpring(1, SPRINGS.snappy);
        }}
        accessibilityRole="button"
        accessibilityLabel={`View receipt for ${tx.description || "wallet activity"}, ${credit ? "plus" : "minus"} ${formatCoins(Math.abs(tx.amount))} coins`}
        accessibilityState={{ busy: loading }}
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      >
        <View style={[styles.iconWell, { backgroundColor: credit ? creditWell() : debitWell() }]}>
          {detailIcon ? (
            <Ionicons name={detailIcon} size={16} color={ink} />
          ) : (
            <TypeGlyph type={tx.transaction_type} color={ink} />
          )}
        </View>
        <View style={styles.copy}>
          <Text style={styles.title} numberOfLines={1}>
            {tx.description || "Wallet activity"}
          </Text>
          <Text style={styles.date} numberOfLines={1}>
            {formatTxDate(tx.created_at)}
          </Text>
        </View>
        {/* The sign is the ledger's, not a typographic choice: a debit prints as
            "-40" on the web because that is `amount.toLocaleString()` of a
            negative number, and two clients whose history disagrees on a
            character is two ledgers. */}
        <Text style={[styles.amount, { color: ink }]} numberOfLines={1} maxFontSizeMultiplier={1.1}>
          {credit ? "+" : ""}
          {tx.amount.toLocaleString()}
        </Text>
        {/* A fixed-width slot so swapping the chevron for the spinner cannot
            shift the amount beside it — the web row's exact reasoning. */}
        <View style={styles.chevronSlot}>
          {loading ? (
            <ActivityIndicator size="small" color={walletMuted()} />
          ) : (
            <Ionicons name="chevron-forward" size={14} color={walletMuted()} />
          )}
        </View>
      </Pressable>
    </Animated.View>
  );
}

/** One icon per `transaction_type`, receipts as the fallback — the web's map. */
export function TypeGlyph({ type, color }: { type: string; color: string }) {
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

/** The web row renders `new Date(tx.created_at).toLocaleString()`. */
export function formatTxDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString();
}

/**
 * All / Received / Spent / Purchases, as a segmented pill.
 *
 * The active tab is the only filled thing in the row, and it is filled with the
 * wallet's action ramp — the same ink the Buy button and the pill wear, so the
 * control reads as "this wallet's own filter" rather than an OS switch.
 */
export function CoinFilterTabs({
  active,
  onChange,
  counts,
}: {
  active: HistoryFilter;
  onChange: (filter: HistoryFilter) => void;
  /** Optional per-tab counts, so a tab that would show nothing says so first. */
  counts?: Partial<Record<HistoryFilter, number>>;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.tabs} accessibilityRole="tablist">
      {HISTORY_FILTERS.map((filter) => {
        const on = filter.id === active;
        const count = counts?.[filter.id];
        return (
          <Pressable
            key={filter.id}
            onPress={() => onChange(filter.id)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={count === undefined ? filter.label : `${filter.label}, ${count} entries`}
            style={({ pressed }) => [styles.tab, on && styles.tabOnShell, pressed && styles.tabPressed]}
          >
            {on ? (
              <LinearGradient
                colors={WALLET_ACTION_GRADIENT}
                start={WALLET_DIAGONAL_START}
                end={WALLET_DIAGONAL_END}
                style={StyleSheet.absoluteFill}
                pointerEvents="none"
              />
            ) : null}
            <Text numberOfLines={1} maxFontSizeMultiplier={1.05} style={[styles.tabText, on && styles.tabTextOn]}>
              {filter.label}
              {count === undefined ? "" : ` ${count}`}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The empty ledger. The chest the profile card already draws, minus the chrome
 *  — an illustration the app owns beats a new asset this bundle has to ship. */
export function CoinHistoryEmpty({ filtered, filterLabel }: { filtered: boolean; filterLabel?: string }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.empty}>
      <View style={styles.emptyMark}>
        <Ionicons name="wallet-outline" size={22} color={WALLET_CYAN} />
      </View>
      <Text style={styles.emptyTitle}>
        {filtered ? `Nothing ${filterLabel?.toLowerCase() ?? "here"} yet` : "No transactions yet"}
      </Text>
      <Text style={styles.emptyBody}>
        {filtered
          ? "The other tabs still have it; this one is only empty of this kind."
          : "Top up, send or receive — every one of those writes a row here, and every row opens a receipt."}
      </Text>
    </View>
  );
}

/** Applies the active tab to a fetched page of rows. Exported so the store's
 *  "N of M" count and the list can never disagree about what is visible. */
export function filterTransactions(rows: CoinTransaction[], filter: HistoryFilter): CoinTransaction[] {
  return rows.filter((tx) => transactionMatchesFilter(tx, filter));
}

const makeStyles = () =>
  StyleSheet.create({
    rowShell: { borderRadius: 14 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      minHeight: 58,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: accentLine(),
      backgroundColor: WALLET_CARD,
    },
    rowPressed: { backgroundColor: cardHover() },
    iconWell: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", flexShrink: 0 },
    copy: { flex: 1, minWidth: 0 },
    title: { color: walletInk(), fontSize: 13, lineHeight: 18, fontWeight: "600" },
    date: { color: walletMuted(), fontSize: 11, lineHeight: 16 },
    amount: { flexShrink: 0, fontSize: 14, fontWeight: "900", fontVariant: ["tabular-nums"] },
    chevronSlot: { width: 14, height: 14, alignItems: "center", justifyContent: "center", flexShrink: 0 },

    tabs: {
      flexDirection: "row",
      gap: 4,
      padding: 3,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: accentLine(),
      backgroundColor: cardHover(),
    },
    tab: { flex: 1, minWidth: 0, alignItems: "center", paddingHorizontal: 4, paddingVertical: 7, borderRadius: 999, overflow: "hidden" },
    tabOnShell: { backgroundColor: "transparent" },
    tabPressed: { opacity: 0.85 },
    tabText: { color: walletMuted(), fontSize: 12, fontWeight: "700" },
    tabTextOn: { color: WALLET_ON_GRADIENT, fontWeight: "800" },

    empty: { alignItems: "center", gap: 10, padding: 28, borderRadius: 16, borderWidth: 1, borderStyle: "dashed", borderColor: accentLine(), backgroundColor: WALLET_CARD },
    emptyMark: {
      width: 46,
      height: 46,
      borderRadius: 23,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(41,181,213,0.12)",
    },
    emptyTitle: { color: walletInk(), fontSize: 14, fontWeight: "800" },
    /* A readable measure for two sentences of explanation. `ch` is a web unit and
     React Native has no font metrics to resolve it against, so the clamp is the
     percentage it was standing in for: ~32 characters at this size is roughly
     four fifths of the narrowest phone this screen has to work on. */
    emptyBody: { color: walletMuted(), fontSize: 11.5, lineHeight: 17, textAlign: "center", maxWidth: "82%" },
  });
