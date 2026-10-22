import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";

import { COIN_UNIT, NGN_PER_100_COINS, unlockRows, type UnlockRow } from "@/lib/coins";
import { formatCoins } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { useStyles } from "@/lib/theme";
import {
  walletCard,
  accentLine,
  accentWash,
  cardLine,
  heroFill,
  sectionAccent,
  walletInk,
  walletMuted,
} from "@/lib/walletTheme";

/**
 * WHAT THE COINS ACTUALLY BUY.
 *
 * A web store can put a price list in a two-column grid and let the copy carry
 * it; on a phone that grid is four taps deep and every row is competing with the
 * purchase button. So the native version is the same six facts, in the same
 * order as `app/premium/page.tsx`, as chips — and the free tier leads, because
 * the first question a reader has is whether they are being charged at all.
 *
 * Every number is `lib/coins.ts` at render time (`unlockRows()`), never a
 * literal here: the server owns the prices, the database enforces them, and a
 * fifth copy in a stylesheet is how a wallet ends up lying.
 */
const ICONS: Record<UnlockRow["id"], React.ComponentProps<typeof Ionicons>["name"]> = {
  free: "chatbubbles-outline",
  chat: "lock-closed-outline",
  hint: "bulb-outline",
  image: "camera-outline",
  voice: "mic-outline",
  feed: "globe-outline",
};

export function CoinUnlockGrid({ title, onOpenSupport }: { title: string; onOpenSupport?: () => void }) {
  const styles = useStyles(makeStyles);
  const rows = unlockRows();

  return (
    <View style={styles.section}>
      <View style={styles.head}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.rate}>{NGN_PER_100_COINS.toLocaleString()} ₦ / 100</Text>
      </View>
      <View style={styles.grid}>
        {rows.map((row) => (
          <UnlockChip key={row.id} row={row} onPress={row.id === "free" ? onOpenSupport : undefined} />
        ))}
      </View>
    </View>
  );
}

function UnlockChip({ row, onPress }: { row: UnlockRow; onPress?: () => void }) {
  const styles = useStyles(makeStyles);
  const { width } = useWindowDimensions();
  const small = width <= 360;
  const free = row.cost === null || row.cost === 0;
  const body = (
    <View style={[styles.chip, small && { padding: 12 }, free && styles.chipFree]}>
      <View style={styles.well}>
        <Ionicons name={ICONS[row.id] ?? "help-circle-outline"} size={16} color={sectionAccent()} />
      </View>
      <View style={styles.copy}>
        <Text style={[styles.label, small && { fontSize: 12.5 }]} numberOfLines={2} maxFontSizeMultiplier={1.05}>
          {row.label}
        </Text>
        <Text style={[styles.note, small && { fontSize: 10.5 }]} numberOfLines={2}>
          {row.note}
        </Text>
      </View>
      <View style={[styles.cost, free && styles.costFree]}>
        <Text style={[styles.costText, free && { color: walletMuted() }]}>
          {free ? "Free" : `${formatCoins(row.cost as number)} ${COIN_UNIT.toLowerCase()}`}
        </Text>
      </View>
    </View>
  );

  if (!onPress) {
    return (
      <View style={styles.cell} accessible accessibilityRole="text" accessibilityLabel={`${row.label}. ${row.cost === null ? "Free" : `${row.cost} ${COIN_UNIT}`}. ${row.note}`}>
        {body}
      </View>
    );
  }

  return (
    <Pressable
      onPress={() => {
        vibrate("tap");
        onPress();
      }}
      accessibilityRole="button"
      style={({ pressed }) => [styles.cell, pressed && styles.pressed]}
    >
      {body}
    </Pressable>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    section: { marginTop: 24 },
    head: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 12 },
    /* `.coins-section-heading h2` */
    title: { color: walletMuted(), fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: .9 },
    /* Size the DIRECT grid children, not their nested cards. Each pair shares
       the remaining width after the 8px gap; copy and cost never share a row. */
    grid: { flexDirection: "row", flexWrap: "wrap", gap: 10, alignItems: "stretch" },
    cell: { flexBasis: "48%", flexGrow: 1, minWidth: 0 },
    /* `.coins-section-heading > span { max-width: 45%; text-align: right;
       font-weight: 600 }` — a rate that wraps is worse than one that clips. */
    rate: { color: walletMuted(), fontSize: 11, fontWeight: "600", maxWidth: "45%", textAlign: "right" },
    /* A flat card with one accent, stacked: icon well, copy, price. The minimum
       height is the same on every chip, which is what keeps a two-column grid
       from looking ragged when one note wraps to a second line. */
    chip: {
      width: "100%",
      minHeight: 152,
      flex: 1,
      flexDirection: "column",
      alignItems: "stretch",
      gap: 8,
      padding: 14,
      borderRadius: 16,
      borderWidth: 1,
      /* `.coins-unlock-chip { border: 1px solid var(--wallet-card-line) }` — the
         accent at 9%, not the 29% `accentLine()`. A grid of chips wearing an
         input's focus ring is not what the store looks like. */
      borderColor: cardLine(),
      backgroundColor: walletCard(),
    },
    /* The free tier is a state, not a second accent: the chip keeps the same
       card and the cost pill goes quiet (see `costFree`). */
    chipFree: {},
    pressed: { opacity: 0.85 },
    well: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: accentWash(),
      flexShrink: 0,
    },
    copy: { flex: 1, minWidth: 0, gap: 3 },
    label: { color: walletInk(), fontSize: 13, lineHeight: 17, fontWeight: "600" },
    note: { color: walletMuted(), fontSize: 11, lineHeight: 15 },
    cost: {
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: accentLine(),
      backgroundColor: accentWash(true),
      flexShrink: 0,
      alignSelf: "flex-end",
    },
    /* `.coins-unlock-chip.is-free .coins-unlock-cost` — the same glass pill at a
       lighter weight of the same ink, not a second accent. */
    costFree: { borderColor: cardLine(), backgroundColor: heroFill() },
    costText: { color: sectionAccent(), fontSize: 11, lineHeight: 16, fontWeight: "800", fontVariant: ["tabular-nums"] },
  });
