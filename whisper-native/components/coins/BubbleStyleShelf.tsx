import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import {
  BUBBLE_STYLES,
  applyBubbleStyle,
  fetchBubbleStyleState,
  watchBubbleStyleState,
  type BubbleStyle,
  type BubbleStyleKey,
  type BubbleStyleState,
} from "@/lib/bubbleStyle";
import { useBubblePreference } from "@/lib/useBubblePreference";
import { vibrate } from "@/lib/haptics";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";
import { accentLine, accentWash, sectionAccent, walletInk, walletMuted } from "@/lib/walletTheme";

/** Choose an included membership style; earlier purchases remain available. */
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
    setState(null);
    if (!userId) return;
    return watchBubbleStyleState(userId, setState);
  }, [userId]);

  const [current] = useBubblePreference(userId);

  const choose = useCallback(
    async (style: BubbleStyle) => {
      if (busy || !userId) return;
      if (current === style.key) return; /* already in use — nothing to charge */
      if (!state?.owned.has(style.key)) { onToast("Chat bubble customization is included with Premium and Gold. Choose a plan above."); return; }
    setBusy(style.key);
      try {
        const result = await applyBubbleStyle(style.key, userId);
        if (result.status === "applied") {
          vibrate("success");
          onToast(`${style.label} applied.`);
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
    [busy, current, onBalanceChange, onToast, refresh, userId, state]
  );

  return (
    <View style={styles.section} accessibilityLabel="Chat bubble styles">
      <View style={styles.head}>
        <Text style={styles.title}>Chat Bubble Styles</Text>
        <Text style={styles.rate}>Included with Premium and Gold</Text>
      </View>

      <View style={styles.grid}>
        {BUBBLE_STYLES.map((style) => {
          const owned = state ? state.owned.has(style.key) : style.key === "aurora";
          const active = current === style.key || (current === null && style.key === "aurora");
          const isBusy = busy === style.key;
          const disabled = !state || isBusy || active;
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
                    : `${style.label} — included with Premium and Gold`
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
                    {active ? "Active" : owned ? "Available" : "Premium / Gold"}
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
                    {active ? "In use" : owned ? "Switch" : "Premium / Gold"}
                  </Text>
                )}
              </View>
            </Pressable>
          );
        })}
      </View>

      <Text style={styles.note}>
        All styles are included while Premium or Gold is active. Aurora is free for everyone. Previously purchased styles remain available.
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

