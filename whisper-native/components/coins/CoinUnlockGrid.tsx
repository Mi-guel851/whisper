import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";

import { COIN_UNIT, NGN_PER_100_COINS, unlockRows, type UnlockRow } from "@/lib/coins";
import { formatCoins } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { useStyles } from "@/lib/theme";
import {
  WALLET_CARD,
  accentLine,
  accentWash,
  amountInk,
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
    <View style={[styles.chip, small && { padding: 10 }, free && styles.chipFree]}>
      <View style={[styles.well, free && styles.wellFree]}>
        <Ionicons name={ICONS[row.id] ?? "help-circle-outline"} size={15} color={free ? amountInk(true) : sectionAccent()} />
      </View>
      <View style={styles.copy}>
        <Text style={[styles.label, small && { fontSize: 14 }]} numberOfLines={2} maxFontSizeMultiplier={1.05}>
          {row.label}
        </Text>
        <Text style={[styles.note, small && { fontSize: 12 }]} numberOfLines={2}>
          {row.note}
        </Text>
      </View>
      <View style={[styles.cost, free && styles.costFree]}>
        <Text style={[styles.costText, free && { color: amountInk(true) }]}>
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
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 },
    title: { color: walletMuted(), fontSize: 13, fontWeight: "600", textTransform: "uppercase", letterSpacing: .5 },
    /* Size the DIRECT grid children, not their nested cards. Each pair shares
       the remaining width after the 8px gap; copy and cost never share a row. */
    grid: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "stretch" },
    cell: { flexBasis: "48%", flexGrow: 1, minWidth: 0 },
    rate: { color: walletMuted(), fontSize: 11 },
    chip: {
      width: "100%",
      minHeight: 181,
      flex: 1,
      flexDirection: "column",
      alignItems: "stretch",
      gap: 8,
      padding: 12,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: accentLine(),
      /* The web chip is the wallet card colour with the accent at 8% — on a light
         theme that reads as white on lilac, on dark as a lift off the canvas. */
      backgroundColor: WALLET_CARD,
    },
    chipFree: { borderColor: "rgba(34,197,94,0.26)" },
    pressed: { opacity: 0.85 },
    well: {
      width: 32,
      height: 32,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: accentWash(),
      flexShrink: 0,
    },
    wellFree: { backgroundColor: "rgba(34,197,94,0.13)" },
    copy: { flex: 1, minWidth: 0, gap: 4 },
    label: { color: walletInk(), fontSize: 15, lineHeight: 19, fontWeight: "600" },
    note: { color: walletMuted(), fontSize: 13, lineHeight: 17 },
    cost: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: accentLine(),
      backgroundColor: accentWash(true),
      flexShrink: 0,
      alignSelf: "flex-end",
    },
    costFree: { borderColor: "rgba(34,197,94,0.28)", backgroundColor: "rgba(34,197,94,0.13)" },
    costText: { color: sectionAccent(), fontSize: 11, fontWeight: "900", fontVariant: ["tabular-nums"] },
  });
