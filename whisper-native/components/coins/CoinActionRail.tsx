import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { SPRINGS, useStyles } from "@/lib/theme";
import {
  walletActionGradient,
  WALLET_DIAGONAL_END,
  WALLET_DIAGONAL_START,
  walletOnGradient,
  heroFill,
  heroLine,
  walletInk,
  walletMuted,
} from "@/lib/walletTheme";

/** Four equal flex cells, matching the web rail without measured-list reflow. */
export type CoinAction = {
  id: string;
  label: string;
  icon: React.ComponentProps<typeof Ionicons>["name"];
  onPress: () => void;
  /** Press-in: preload whatever the press opens (lazy sheet chunks). */
  onPressIn?: () => void;
  disabled?: boolean;
  /** Quiet cells (More) drop the gradient well so the loud ones stay the loud ones. */
  quiet?: boolean;
  /** This cell opens a centre MorphSheet; record its press origin for the morph. */
  recordOrigin?: boolean;
  accessibilityLabel?: string;
};

export function CoinActionRail({ actions }: { actions: CoinAction[] }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.railWrap}>
      {actions.map((action) => <RailCell key={action.id} action={action} />)}
    </View>
  );
}

function RailCell({ action }: { action: CoinAction }) {
  const styles = useStyles(makeStyles);
  const reduced = useReducedMotion();
  const { width } = useWindowDimensions();
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View style={[styles.cell, animatedStyle]}>
      <Pressable
        recordOrigin={action.recordOrigin}
        onPress={action.onPress}
        disabled={action.disabled}
        onPressIn={() => {
          if (!reduced) scale.value = withSpring(0.93, SPRINGS.snappy);
          action.onPressIn?.();
        }}
        onPressOut={() => {
          
        }}
        accessibilityRole="button"
        accessibilityLabel={action.accessibilityLabel ?? action.label}
        accessibilityState={{ disabled: Boolean(action.disabled) }}
        style={({ pressed }) => [
          styles.cellButton,
          pressed && styles.cellPressed,
          action.disabled && styles.cellDisabled,
        ]}
      >
        {/* THE WELL — a 52dp circle, gradient for the primary actions and glass
            for the quiet one. It is its own container so the glyph never sits
            against the label: 8dp of air, then the 11dp caption. Solid gradient,
            not blurred, so it reads as a tap target on a glass page. */}
        {/* `@media (max-width: 360px) { .coins-action-well { width: 48px;
            height: 48px } }` — the one place the reference lets the circle
            shrink; the grid tracks are what scale everywhere else. */}
        <View style={[styles.well, width <= 360 && styles.wellSmall, action.quiet && styles.quietWell]}>
          {action.quiet ? null : (
            <LinearGradient
              colors={walletActionGradient()}
              start={WALLET_DIAGONAL_START}
              end={WALLET_DIAGONAL_END}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
          )}
          <Ionicons name={action.icon} size={width <= 360 ? 18 : 20} color={action.quiet ? walletInk() : walletOnGradient()} />
        </View>
        <Text style={[styles.label, width <= 360 && { fontSize: 10.5 }]} numberOfLines={1} maxFontSizeMultiplier={1.05}>
          {action.label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    /* The web rule is `grid-template-columns: repeat(4,minmax(0,1fr))`, so the
       cell is a quarter of the row minus the gaps — not a fixed 88px that would
       either strand whitespace or overflow on a 320dp phone. */
    /* `.coins-actions { gap: 10px; margin-top: 22px }` — the web rail's own
       numbers, so the four wells sit 10dp apart and 22 below the header. */
    railWrap: { flexDirection: "row", gap: 10, marginTop: 22 },
    cell: { flex: 1, minWidth: 0 },
    /* No card around the control: the circle IS the container, and the label is
       the caption under it. The whole cell is still the hit target. */
    cellButton: {
      alignItems: "center",
      justifyContent: "flex-start",
      gap: 8,
      /* `.coins-action { padding: 4px 0 2px }` */
      paddingVertical: 4,
      paddingHorizontal: 0,
      borderRadius: 14,
      borderWidth: 0,
      backgroundColor: "transparent",
    },
    cellPressed: { opacity: 0.88 },
    cellDisabled: { opacity: 0.45 },
    well: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      flexShrink: 0,
      /* `.coins-action-well { box-shadow: 0 6px 18px brand 32% }` is the one
         web declaration this file does not reproduce: view shadows on controls
         are banned here (`native-flat-controls`, `scrubGlow`), because an iOS
         view shadow can silhouette the glyph inside it. The gradient circle
         still separates itself from the page by ink. */
    },
    wellSmall: { width: 48, height: 48, borderRadius: 24 },
    /* `.coins-action--quiet .coins-action-well { background: hero-fill-strong;
       border: 1px solid hero-line; box-shadow: none }` */
    quietWell: { backgroundColor: heroFill(true), borderWidth: 1, borderColor: heroLine() },
    label: { color: walletMuted(), fontSize: 11, lineHeight: 14, fontWeight: "600", textAlign: "center", alignSelf: "stretch", includeFontPadding: false },
  });
