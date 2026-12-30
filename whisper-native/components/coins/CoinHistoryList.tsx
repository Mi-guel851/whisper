import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { ArrowDownLeftGlyph, ArrowUpRightGlyph, CoinsGlyph } from "@/components/CoinsGlyph";
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { CoinChestIllustration } from "@/components/coins/CoinChestIllustration";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { HISTORY_FILTERS, transactionMatchesFilter, type HistoryFilter } from "@/lib/coins";
import { formatCoins } from "@/lib/format";
import { SPRINGS, useStyles } from "@/lib/theme";
import type { CoinTransaction } from "@/lib/types";
import {
  walletActionGradient,
  walletCard,
  WALLET_DIAGONAL_END,
  WALLET_DIAGONAL_START,
  walletOnGradient,
  accentLine,
  accentWash,
  amountInk,
  cardHover,
  cardLine,
  sectionAccent,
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
  onPressIn,
}: {
  tx: CoinTransaction;
  loading?: boolean;
  onPress: () => void;
  onPressIn?: () => void;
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
          onPressIn?.();
        }}
        onPressOut={() => {
          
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
                colors={walletActionGradient()}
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

/**
 * `Wallet History` and the count beside it — the web's ledger heading, which
 * lives inside `components/wallet/TransactionHistory.tsx` and therefore appears
 * on every surface that renders a ledger.
 *
 * The count answers "how much of this am I looking at": `4 of 37` under All,
 * `0 of 3 purchases` under a filter, and a `+` when the server has more rows
 * than this session has fetched. Without it the Show more button is the only
 * hint that the list is a window.
 */
export function CoinHistoryHeading({
  visible,
  total,
  filtered,
  filterLabel,
  hasMore,
}: {
  /** Rows currently rendered. */
  visible: number;
  /** Rows held in memory for the active filter. */
  total: number;
  /** Whether a filter narrower than All is active. */
  filtered: boolean;
  filterLabel: string;
  hasMore: boolean;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.heading}>
      <Text style={styles.headingTitle}>Wallet History</Text>
      {total > 0 ? (
        <Text style={styles.headingCount} numberOfLines={1}>
          {filtered
            ? `${visible} of ${total} ${filterLabel.toLowerCase()}`
            : `${visible} of ${total}${hasMore ? "+" : ""}`}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * The empty ledger: the chest the profile card already draws, sized down, on the
 * card — exactly the web's `.coins-empty`.
 *
 * `onShowAll` is what makes a filtered empty state recoverable: "Nothing
 * purchases yet" on a ledger that has rows under another tab is a dead end
 * unless the tab that has them is one tap away.
 */
export function CoinHistoryEmpty({
  filtered,
  filterLabel,
  onShowAll,
}: {
  filtered: boolean;
  filterLabel?: string;
  onShowAll?: () => void;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.empty}>
      <CoinChestIllustration width={88} />
      <Text style={styles.emptyTitle}>
        {filtered ? `Nothing ${filterLabel?.toLowerCase() ?? "here"} yet` : "No transactions yet"}
      </Text>
      <Text style={styles.emptyBody}>
        {filtered
          ? "The other tabs still have it; this one is only empty of this kind."
          : "Top up, send or receive — every one of those writes a row here, and every row opens a receipt."}
      </Text>
      {filtered && onShowAll ? (
        <Pressable onPress={onShowAll} style={({ pressed }) => [styles.emptyCta, pressed && styles.rowPressed]} accessibilityRole="button">
          <Text style={styles.emptyCtaText}>Show everything</Text>
        </Pressable>
      ) : null}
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
      /* `.coins-history-row { border: 1px solid var(--wallet-card-line) }` */
      borderColor: cardLine(),
      backgroundColor: walletCard(),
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
      borderColor: cardLine(),
      /* `.coins-filter-tabs { background: var(--wallet-card) }` */
      backgroundColor: walletCard(),
    },
    tab: { flex: 1, minWidth: 0, alignItems: "center", paddingHorizontal: 4, paddingVertical: 7, borderRadius: 999, overflow: "hidden" },
    tabOnShell: { backgroundColor: "transparent" },
    tabPressed: { opacity: 0.85 },
    tabText: { color: walletMuted(), fontSize: 12, fontWeight: "700" },
    tabTextOn: { color: walletOnGradient(), fontWeight: "800" },

    /* `.coins-ledger-heading` — the h2 the web ledger renders above its rows. */
    /* `.coins-ledger-heading { margin-bottom: 10px }` — the toolbar above it
       already carries its own 10px, so there is no top margin here. */
    heading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 10 },
    headingTitle: { color: walletMuted(), fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: .9 },
    headingCount: { color: walletMuted(), fontSize: 11, fontWeight: "600", fontVariant: ["tabular-nums"], flexShrink: 0 },
    empty: { alignItems: "center", gap: 10, paddingVertical: 28, paddingHorizontal: 20, borderRadius: 16, borderWidth: 1, borderStyle: "dashed", borderColor: accentLine(), backgroundColor: walletCard() },
    emptyTitle: { color: walletInk(), fontSize: 14, fontWeight: "800" },
    /* `.coins-empty .coins-refresh` — the same pill the toolbar uses, reused as
       the one way out of a filtered dead end. */
    emptyCta: { marginTop: 4, paddingHorizontal: 12, minHeight: 30, justifyContent: "center", borderRadius: 999, borderWidth: 1, borderColor: accentLine(), backgroundColor: accentWash(true) },
    emptyCtaText: { color: sectionAccent(), fontSize: 11.5, fontWeight: "700" },
    /* A readable measure for two sentences of explanation. `ch` is a web unit and
     React Native has no font metrics to resolve it against, so the clamp is the
     percentage it was standing in for: ~32 characters at this size is roughly
     four fifths of the narrowest phone this screen has to work on. */
    emptyBody: { color: walletMuted(), fontSize: 11.5, lineHeight: 18, textAlign: "center", maxWidth: "82%" },
  });
