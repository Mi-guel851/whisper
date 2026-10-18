import { LinearGradient } from "expo-linear-gradient";
import React, { useEffect, useState } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { WALLET_ACTION_GRADIENT, WALLET_ON_GRADIENT } from "@/lib/walletTheme";

/**
 * COINS FLYING TO THE RECIPIENT.
 *
 * What a sent transfer looks like when the app is allowed to say something:
 * a handful of coin marks leave the centre of the screen, travel up and out
 * along fanned arcs, and fade — about 900ms, one layer, then it is gone.
 *
 * WHY IT LIVES ABOVE THE SCREEN AND NOT INSIDE THE SHEET
 * The sheet closes the moment the database answers (that is the web's sequence:
 * the modal dismisses, the receipt opens), so an animation owned by the form
 * would be unmounted by the thing it is celebrating. The store owns this layer,
 * which lets the coins fly while the receipt slides in behind them.
 *
 * WHY IT COSTS NOTHING WHEN IDLE
 * `active === false` renders `null` — no Animated.View, no shared values, no
 * animation handle. Six transforms and six opacities run for the length of the
 * burst, on the UI thread, and then the component is not in the tree at all.
 * Under reduced motion the coins arrive in place instead of travelling: the
 * burst stays (it is the confirmation), the arcs do not.
 */
const ARCS = [
  { dx: -132, dy: -196, delay: 0, size: 26 },
  { dx: -58, dy: -244, delay: 60, size: 20 },
  { dx: 18, dy: -266, delay: 30, size: 30 },
  { dx: 92, dy: -232, delay: 95, size: 22 },
  { dx: 158, dy: -176, delay: 45, size: 26 },
  { dx: -176, dy: -128, delay: 120, size: 18 },
];

export function FlyingCoins({ active, onDone }: { active: boolean; onDone?: () => void }) {
  const reduced = useReducedMotion();
  const { height } = useWindowDimensions();
  const [mounted, setMounted] = useState(active);

  useEffect(() => {
    if (active) setMounted(true);
  }, [active]);

  return mounted ? <Burst reduced={reduced} height={height} onDone={onDone} active={active} /> : null;
}

function Burst({
  reduced,
  height,
  onDone,
  active,
}: {
  reduced: boolean;
  height: number;
  onDone?: () => void;
  active: boolean;
}) {
  const progress = useSharedValue(0);

  useEffect(() => {
    if (!active) {
      progress.value = 0;
      return;
    }
    progress.value = withTiming(1, { duration: 880, easing: Easing.out(Easing.cubic) });
    const timer = setTimeout(() => onDone?.(), 940);
    return () => clearTimeout(timer);
  }, [active, onDone, progress]);

  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.layer, { top: height * 0.46 }]}>
      {ARCS.map((arc, index) => (
        <Coin key={index} arc={arc} progress={progress} reduced={reduced} />
      ))}
    </View>
  );
}

function Coin({
  arc,
  progress,
  reduced,
}: {
  arc: { dx: number; dy: number; delay: number; size: number };
  progress: SharedValue<number>;
  reduced: boolean;
}) {
  const style = useAnimatedStyle(() => {
    const t = progress.value;
    /* A parabola: fast up, easing out at the top — the shape of something
       thrown, not something translated. */
    const lift = 1 - (1 - t) * (1 - t);
    return reduced
      ? { opacity: t < 0.5 ? t * 2 : (1 - t) * 2, transform: [{ scale: 0.8 + lift * 0.35 }] }
      : {
          opacity: t < 0.72 ? 1 : 1 - (t - 0.72) / 0.28,
          transform: [
            { translateX: arc.dx * lift },
            { translateY: arc.dy * lift - 46 * (1 - lift) },
            { scale: 0.42 + lift * 0.66 },
          ],
        };
  });

  return (
    <Animated.View style={[styles.coin, { width: arc.size, height: arc.size, borderRadius: arc.size / 2 }, style]}>
      <LinearGradient colors={WALLET_ACTION_GRADIENT} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={styles.coinRim} />
      <View style={styles.coinCore}>
        <View style={styles.coinDot} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  layer: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 0,
    alignItems: "center",
    zIndex: 60,
  },
  coin: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  /* The rim is the coin's own highlight rather than a shadow — the app retires
     shadows (`lib/theme.ts`), and a 1px inset ring reads as a milled edge. */
  /* Four zeros rather than `StyleSheet.absoluteFillObject`: that key is not in
     this React Native version's public types, and a style spread that stops
     compiling is how an invisible rim becomes a missing one. */
  coinRim: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.45)",
  },
  coinCore: {
    width: "62%",
    height: "62%",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  coinDot: { width: 4, height: 4, borderRadius: 2, backgroundColor: WALLET_ON_GRADIENT, opacity: 0.9 },
});
