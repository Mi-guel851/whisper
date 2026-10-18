import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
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
  heroSoftInk,
} from "@/lib/walletTheme";

/**
 * THE ACTION RAIL — Buy Coins · Send Coins · History · More.
 *
 * A horizontal `FlatList`, four cells at a time, each a small rounded square of
 * gradient with a lone glyph in it and its label underneath. It is the one row
 * the reference wallets all have, and for a reason: the four things anybody
 * does with a wallet, reachable from wherever the balance is.
 *
 * WHY A FLATLIST AND NOT FOUR BOXES IN A ROW
 * Because the fifth action is always coming (tip, gift, dispute), and a row of
 * four fixed flex children turns into a layout war the day it arrives. The list
 * scrolls, keeps every cell the same width and needs no new branch. On the widths
 * where four fit — which is every phone this app ships to — nothing scrolls, so
 * it *looks* exactly like a grid.
 *
 * WHY THE SPRING
 * `SPRINGS.snappy` is the app's press curve (used by `GradientButton`, the FAB and
 * the tab icons). A rail you can feel press is the difference between a fintech
 * app and a form; under reduced motion the scale is skipped and only the dim
 * pressed state remains.
 */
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
  const [width, setWidth] = useState(0);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    setWidth((current) => (next > 0 && next !== current ? next : current));
  }, []);

  return (
    <View style={styles.railWrap} onLayout={onLayout}>
      <FlatList
        horizontal
        data={actions}
        keyExtractor={(action) => action.id}
        showsHorizontalScrollIndicator={false}
        scrollEnabled={false}
        style={width > 0 ? { maxWidth: width } : undefined}
        contentContainerStyle={styles.railContent}
        renderItem={({ item, index }) => <RailCell action={item} index={index} />}
      />
    </View>
  );
}

function RailCell({ action, index }: { action: CoinAction; index: number }) {
  const styles = useStyles(makeStyles);
  const reduced = useReducedMotion();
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
        <View style={styles.well}>
          {action.quiet ? (
            <View style={[StyleSheet.absoluteFill, styles.quietWell]} />
          ) : (
            <LinearGradient
              colors={WALLET_ACTION_GRADIENT}
              start={WALLET_DIAGONAL_START}
              end={WALLET_DIAGONAL_END}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
          )}
          <Ionicons name={action.icon} size={17} color={WALLET_ON_GRADIENT} />
        </View>
        <Text style={styles.label} numberOfLines={1} maxFontSizeMultiplier={1.05}>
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
    railWrap: { marginTop: 20 },
    railContent: { gap: 8 },
    cell: { flexGrow: 1, flexBasis: 0, minWidth: 68 },
    cellButton: {
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      paddingVertical: 12,
      paddingHorizontal: 4,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: heroLine(),
      backgroundColor: heroFill(),
    },
    cellPressed: { backgroundColor: heroFill(true) },
    cellDisabled: { opacity: 0.5 },
    well: {
      width: 38,
      height: 38,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    quietWell: { backgroundColor: "rgba(255,255,255,0.14)", borderRadius: 13 },
    label: { color: heroSoftInk(), fontSize: 11, fontWeight: "700", letterSpacing: 0.1 },
  });
