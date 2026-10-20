import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { SPRINGS, useStyles } from "@/lib/theme";
import {
  WALLET_ACTION_GRADIENT,
  WALLET_DIAGONAL_END,
  WALLET_DIAGONAL_START,
  WALLET_ON_GRADIENT,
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
  disabled?: boolean;
  /** Quiet cells (More) drop the gradient well so the loud ones stay the loud ones. */
  quiet?: boolean;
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
        onPress={action.onPress}
        disabled={action.disabled}
        onPressIn={() => {
          if (!reduced) scale.value = withSpring(0.93, SPRINGS.snappy);
        }}
        onPressOut={() => {
          scale.value = withSpring(1, SPRINGS.snappy);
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
        <View style={[styles.well, action.quiet && styles.quietWell]}>
          {action.quiet ? null : (
            <LinearGradient
              colors={WALLET_ACTION_GRADIENT}
              start={WALLET_DIAGONAL_START}
              end={WALLET_DIAGONAL_END}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
          )}
          <Ionicons name={action.icon} size={20} color={action.quiet ? walletInk() : WALLET_ON_GRADIENT} />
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
    railWrap: { flexDirection: "row", gap: 12, marginTop: 20 },
    cell: { flex: 1, minWidth: 0 },
    /* No card around the control: the circle IS the container, and the label is
       the caption under it. The whole cell is still the hit target. */
    cellButton: {
      alignItems: "center",
      justifyContent: "flex-start",
      gap: 8,
      paddingVertical: 6,
      paddingHorizontal: 2,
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
    },
    quietWell: { backgroundColor: heroFill(true), borderWidth: 1, borderColor: heroLine() },
    label: { color: walletMuted(), fontSize: 11, lineHeight: 14, fontWeight: "600", textAlign: "center", alignSelf: "stretch", includeFontPadding: false },
  });
