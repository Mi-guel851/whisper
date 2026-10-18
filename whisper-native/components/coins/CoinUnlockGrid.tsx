import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { COIN_UNIT, unlockRows, type UnlockRow } from "@/lib/coins";
import { formatCoins } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { GLASS, useStyles } from "@/lib/theme";
import {
  WALLET_CARD,
  accentLine,
  accentWash,
  amountInk,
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
  const free = row.cost === null || row.cost === 0;
  const body = (
    <View style={[styles.chip, free && styles.chipFree]}>
      <View style={[styles.well, free && styles.wellFree]}>
        <Ionicons name={ICONS[row.id] ?? "help-circle-outline"} size={15} color={free ? amountInk(true) : walletMuted()} />
      </View>
      <View style={styles.copy}>
        <Text style={styles.label} numberOfLines={2} maxFontSizeMultiplier={1.05}>
          {row.label}
        </Text>
        <Text style={styles.note} numberOfLines={2}>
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
      <View accessible accessibilityRole="text" accessibilityLabel={`${row.label}. ${row.cost === null ? "Free" : `${row.cost} ${COIN_UNIT}`}. ${row.note}`}>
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
      style={({ pressed }) => [pressed && styles.pressed]}
    >
      {body}
    </Pressable>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    section: { marginTop: 24 },
    head: { flexDirection: "row", alignItems: "center", marginBottom: 12 },
    title: { color: walletInk(), fontSize: 18, fontWeight: "700", letterSpacing: -0.2 },
    /* Web: `grid-template-columns: repeat(2, minmax(0,1fr)); gap: 10px`, which
       in RN is a wrap row at 48.5% each. Same arithmetic as the package grid so
       the two grids line up on the same vertical rhythm. */
    grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
    chip: {
      width: "48.5%",
      flexGrow: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      padding: 11,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: accentLine(),
      /* The web chip is the wallet card colour with the accent at 8% — on a light
         theme that reads as white on lilac, on dark as a lift off the canvas. */
      backgroundColor: WALLET_CARD,
    },
    chipFree: { borderColor: "rgba(34,197,94,0.26)" },
    pressed: { opacity: 0.85 },
    well: {
      width: 34,
      height: 34,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: accentWash(),
      flexShrink: 0,
    },
    wellFree: { backgroundColor: "rgba(34,197,94,0.13)" },
    copy: { flex: 1, minWidth: 0, gap: 1 },
    label: { color: walletInk(), fontSize: 12, fontWeight: "700" },
    note: { color: walletMuted(), fontSize: 10.5, lineHeight: 14 },
    cost: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: accentLine(),
      backgroundColor: accentWash(true),
      flexShrink: 0,
    },
    costFree: { borderColor: "rgba(34,197,94,0.28)", backgroundColor: "rgba(34,197,94,0.13)" },
    costText: { color: walletInk(), fontSize: 11, fontWeight: "900", fontVariant: ["tabular-nums"] },
  });
