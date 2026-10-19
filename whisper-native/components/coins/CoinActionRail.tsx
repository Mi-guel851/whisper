import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { SPRINGS, useStyles } from "@/lib/theme";
import {
  WALLET_ON_GRADIENT,
  heroFill,
  heroLine,
  heroSoftInk,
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
          if (!reduced) scale.value = withSpring(0.94, SPRINGS.snappy);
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
        <View style={[styles.well, action.quiet && styles.quietWell]}>
          <Ionicons name={action.icon} size={17} color={WALLET_ON_GRADIENT} />
        </View>
        <Text style={[styles.label, width <= 360 && { fontSize: 10 }]} numberOfLines={1} maxFontSizeMultiplier={1.05}>
          {action.label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    /* The web rule is `grid-template-columns: repeat(4, minmax(0,1fr))`, so the
       cell is a quarter of the row minus the gaps — not a fixed 88px that would
       either strand whitespace or overflow on a 320dp phone. */
    railWrap: { flexDirection: "row", gap: 8, marginTop: 8 },
    cell: { flex: 1, minWidth: 0 },
    cellButton: {
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      paddingVertical: 4,
      paddingHorizontal: 2,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: heroLine(),
      backgroundColor: heroFill(),
    },
    cellPressed: { backgroundColor: heroFill(true) },
    cellDisabled: { opacity: 0.5 },
    well: {
      width: 24,
      height: 24,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    quietWell: { backgroundColor: "rgba(255,255,255,0.14)", borderRadius: 8 },
    label: { color: heroSoftInk(), fontSize: 11, lineHeight: 14, fontWeight: "600", textAlign: "center", alignSelf: "stretch", includeFontPadding: false },
  });
