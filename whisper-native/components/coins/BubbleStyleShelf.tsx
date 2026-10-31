import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";

import {
  BUBBLE_STYLES,
  applyBubbleStyle,
  fetchBubbleStyleState,
  type BubbleStyle,
  type BubbleStyleKey,
  type BubbleStyleState,
} from "@/lib/bubbleStyle";
import { useBubblePreference } from "@/lib/useBubblePreference";
import { BUBBLE_STYLE_COST } from "@/lib/coins";
import { vibrate } from "@/lib/haptics";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";
import { accentLine, accentWash, sectionAccent, walletInk, walletMuted } from "@/lib/walletTheme";

/**
 * THE BUBBLE-STYLE SHELF — the native port of
 * `components/wallet/BubbleStylePicker.tsx`, in the same place in the page
 * order (after Buy Coins, before the ledger) and with the same rules.
 *
 * WHY IT IS ON THE WALLET AT ALL
 * The wallet is where coins are bought, so it is where they are visibly spent.
 * Bubble styles cost coins in chat too, but a purchase nobody can preview is a
 * purchase nobody makes.
 *
 * EVERYTHING ABOUT THE PURCHASE IS THE SERVER'S WORD
 * `apply_bubble_style(p_style, p_expected_price)` charges 5 coins the first
 * time a style is chosen, 0 for one already owned, and refuses if its price has
 * moved since this screen rendered. So:
 *   • the price shown is the constant the server is asked about, never a guess;
 *   • "owned" comes from `user_bubble_styles`, not from having tapped it here;
 *   • "active" comes from `user_preferences.bubble_style`, so another device's
 *     purchase shows up correctly;
 *   • nothing is marked bought until the RPC returns `charged`/`balance`.
 * A style that shows "owned" but isn't is a lie that costs money on the next
 * tap, which is why this never optimistically flips.
 *
 * THE PREVIEW IS THE PRODUCT: a real outgoing bubble in the style's own
 * colours, not a palette chip. A swatch sells a colour; a bubble sells a chat.
 */
const PREVIEW_TEXT = "Hey, look at this 👀";

export function BubbleStyleShelf({
  userId,
  balance,
  onBalanceChange,
  onToast,
}: {
  userId: string | null;
  balance: number;
  onBalanceChange: (next: number) => void;
  onToast: (message: string) => void;
}) {
  const styles = useStyles(makeStyles);
  const [state, setState] = useState<BubbleStyleState | null>(null);
  const [busy, setBusy] = useState<BubbleStyleKey | null>(null);

  const refresh = useCallback(async () => {
    if (!userId) {
      setState(null);
      return;
    }
    try {
      setState(await fetchBubbleStyleState(userId));
    } catch {
      /* Leave the previous state: a failed read is not evidence that nothing
         is owned. The cards fall back to the default-ownership rendering. */
    }
  }, [userId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const [current] = useBubblePreference(userId);

  const choose = useCallback(
    async (style: BubbleStyle) => {
      if (busy || !userId) return;
      if (current === style.key) return; /* already in use — nothing to charge */
      setBusy(style.key);
      try {
        const result = await applyBubbleStyle(style.key, userId);
        if (result.status === "applied") {
          vibrate("success");
          onToast(
            result.charged > 0
              ? `${style.label} is yours — ${result.charged} coins.`
              : `${style.label} restored — it's already yours.`
          );
          if (typeof result.balance === "number") onBalanceChange(result.balance);
          await refresh();
        } else {
          vibrate("warning");
          onToast(result.message);
        }
      } finally {
        setBusy(null);
      }
    },
    [busy, current, onBalanceChange, onToast, refresh, userId]
  );

  return (
    <View style={styles.section} accessibilityLabel="Chat bubble styles">
      <View style={styles.head}>
        <Text style={styles.title}>Chat Bubble Styles</Text>
        <Text style={styles.rate}>{BUBBLE_STYLE_COST} coins per style · yours forever</Text>
      </View>

      <View style={styles.grid}>
        {BUBBLE_STYLES.map((style) => {
          const owned = state ? state.owned.has(style.key) : style.key === "aurora";
          const active = current === style.key || (current === null && style.key === "aurora");
          const affordable = balance >= BUBBLE_STYLE_COST;
          const isBusy = busy === style.key;
          const disabled = isBusy || active || (!owned && !affordable);
          return (
            <Pressable
              key={style.key}
              onPress={() => void choose(style)}
              disabled={disabled}
              style={({ pressed }) => [
                styles.card,
                active && styles.cardActive,
                pressed && !disabled && styles.cardPressed,
                disabled && !active && styles.cardDim,
              ]}
              accessibilityRole="button"
              accessibilityState={{ selected: active, disabled }}
              accessibilityLabel={
                active
                  ? `${style.label} — your current style`
                  : owned
                    ? `Switch back to ${style.label}`
                    : `Buy ${style.label} for ${BUBBLE_STYLE_COST} coins`
              }
            >
              {/* The native catalogue carries the outgoing gradient itself
                  (`colors: [from, to]`), so the preview is a real bubble in
                  that gradient rather than a flat swatch of one stop. */}
              <View style={styles.preview}>
                <LinearGradient
                  colors={style.colors}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                <Text style={styles.previewText} numberOfLines={1}>
                  {PREVIEW_TEXT}
                </Text>
              </View>

              <View style={styles.nameRow}>
                <Text style={styles.name} numberOfLines={1}>
                  {style.label}
                </Text>
                <View style={[styles.badge, active && styles.badgeActive, owned && !active && styles.badgeOwned]}>
                  {active ? <Ionicons name="checkmark" size={10} color={COLORS.contrast} /> : null}
                  {!owned ? <Ionicons name="sparkles" size={10} color={sectionAccent()} /> : null}
                  <Text style={[styles.badgeText, active && styles.badgeTextActive]}>
                    {active ? "Active" : owned ? "Owned" : `${BUBBLE_STYLE_COST} coins`}
                  </Text>
                </View>
              </View>

              <Text style={styles.blurb} numberOfLines={2}>
                {style.blurb}
              </Text>

              <View style={styles.actionRow}>
                {isBusy ? (
                  <ActivityIndicator size="small" color={walletMuted()} />
                ) : (
                  <Text style={[styles.action, active && styles.actionActive]}>
                    {active ? "In use" : owned ? "Switch" : affordable ? "Buy & apply" : "Need more coins"}
                  </Text>
                )}
              </View>
            </Pressable>
          );
        })}
      </View>

      <Text style={styles.note}>
        Buy once, use on every device — restoring an owned style is free. Aurora, the classic look,
        is free for everyone.
      </Text>
    </View>
  );
}

const makeStyles = () => {
  const isDark = GLASS.tint === "dark";
  return StyleSheet.create({
    section: { marginTop: 18, gap: 10 },
    head: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 8 },
    title: { color: walletInk(), fontSize: 16, fontWeight: "800", letterSpacing: -0.2, flexShrink: 1 },
    rate: { color: walletMuted(), fontSize: 11.5, fontWeight: "700" },
    grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
    card: {
      width: "47.6%",
      flexGrow: 1,
      minWidth: 148,
      padding: 10,
      borderRadius: RADIUS.lg,
      borderWidth: 1,
      borderColor: accentLine(),
      backgroundColor: isDark ? "rgba(255,255,255,0.035)" : "rgba(255,255,255,0.72)",
      gap: 6,
    },
    cardActive: { borderColor: sectionAccent() },
    cardPressed: { opacity: 0.85 },
    cardDim: { opacity: 0.72 },
    preview: {
      height: 46,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: GLASS.border,
      paddingHorizontal: 10,
      justifyContent: "center",
      overflow: "hidden",
    },
    previewText: { color: "#ffffff", fontSize: 12, fontWeight: "600" },
    nameRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
    name: { color: walletInk(), fontSize: 13.5, fontWeight: "800", flexShrink: 1 },
    badge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: accentWash(),
    },
    badgeActive: { backgroundColor: sectionAccent() },
    badgeOwned: { backgroundColor: accentWash() },
    badgeText: { color: sectionAccent(), fontSize: 9.5, fontWeight: "800" },
    badgeTextActive: { color: COLORS.contrast },
    blurb: { color: walletMuted(), fontSize: 11.5, lineHeight: 15 },
    actionRow: { minHeight: 18, justifyContent: "center" },
    action: { color: walletMuted(), fontSize: 11.5, fontWeight: "800" },
    actionActive: { color: sectionAccent() },
    note: { color: walletMuted(), fontSize: 11.5, lineHeight: 16 },
  });
};

export default BubbleStyleShelf;

