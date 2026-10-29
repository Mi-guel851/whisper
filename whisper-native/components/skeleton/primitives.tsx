import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { AppState, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { COLORS, GLASS, RADIUS } from "@/lib/theme";

/**
 * WHISPER'S SKELETON SYSTEM - ONE PULSE PER SCREEN.
 *
 * Every placeholder on a screen reads the SAME shared value, so a feed of
 * twelve cards animates with one native-driver timing loop instead of twelve
 * (the old `SkeletonRow` started a `withRepeat` per element). The provider
 * owns the loop's lifecycle: it cancels on unmount, pauses while the app is
 * backgrounded, and never starts at all when Android's reduce-motion
 * accessibility setting is on - placeholders then render at a calm static
 * opacity instead of pulsing.
 *
 * Colours come from the live theme: near-black surfaces keep the reference
 * artwork's charcoal/violet-tinted low contrast; light theme derives its wash
 * from the same ink the rest of the app dims with.
 */

type SharedPulse = { value: SharedValue<number>; register: () => () => void };
const PulseContext = createContext<SharedPulse | null>(null);

/** 0 -> 1 -> 0 over 1.8s; primitives map it to opacity 1 -> 0.55 -> 1. */
function runPulse(value: SharedValue<number>) {
  value.value = 0;
  value.value = withRepeat(withSequence(withTiming(1, { duration: 900 }), withTiming(0, { duration: 900 })), -1, false);
}

export function SkeletonPulseProvider({ children }: { children: React.ReactNode }) {
  const pulse = useSharedValue(0);
  const reduceMotion = useReducedMotion();
  const [consumers, setConsumers] = useState(0);
  const register = useCallback(() => {
    setConsumers((count) => count + 1);
    return () => setConsumers((count) => Math.max(0, count - 1));
  }, []);
  const shared = useMemo(() => ({ value: pulse, register }), [pulse, register]);

  useEffect(() => {
    // Most screens spend nearly all of their life with no skeleton at all.
    // Do not keep an invisible repeating animation running under every tab.
    if (consumers === 0) {
      cancelAnimation(pulse);
      return;
    }
    if (reduceMotion) {
      pulse.value = 0.45; // static, calm mid-opacity - no motion at all
      return;
    }
    runPulse(pulse);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        runPulse(pulse);
      } else {
        cancelAnimation(pulse); // backgrounded: freeze, don't burn UI-thread frames
      }
    });
    return () => {
      sub.remove();
      cancelAnimation(pulse);
    };
  }, [pulse, reduceMotion, consumers > 0]);

  return <PulseContext.Provider value={shared}>{children}</PulseContext.Provider>;
}

/** Shared pulse when inside a provider; a private, self-cleaning one outside. */
function usePulse(): SharedValue<number> {
  const shared = useContext(PulseContext);
  const local = useSharedValue(0);
  const reduceMotion = useReducedMotion();
  useEffect(() => {
    if (shared) return shared.register();
    if (reduceMotion) {
      local.value = 0.45;
      return;
    }
    runPulse(local);
    return () => cancelAnimation(local);
  }, [shared, local, reduceMotion]);
  return shared?.value ?? local;
}

function usePulseStyle(pulse: SharedValue<number>) {
  return useAnimatedStyle(() => ({ opacity: 1 - 0.45 * pulse.value }));
}

/** Theme-aware placeholder inks: charcoal + violet tint, never bright. */
export function skeletonInk() {
  const dark = GLASS.tint === "dark";
  return {
    base: dark ? "rgba(255,255,255,0.08)" : "rgba(23,18,48,0.09)",
    strong: dark ? "rgba(255,255,255,0.13)" : "rgba(23,18,48,0.14)",
    tint: dark ? "rgba(139,92,246,0.16)" : "rgba(109,63,224,0.13)",
    card: dark ? "#121216" : "#FFFFFF",
    canvas: dark ? "#0B0B0F" : COLORS.background,
  };
}

export function SkeletonBox({
  width,
  height,
  radius = RADIUS.sm,
  strong = false,
  tint = false,
  style,
}: {
  width?: number | string;
  height: number;
  radius?: number;
  strong?: boolean;
  tint?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const pulse = usePulse();
  const animated = usePulseStyle(pulse);
  const ink = skeletonInk();
  return (
    <Animated.View
      style={[
        {
          width: width ?? "100%",
          height,
          borderRadius: radius,
          backgroundColor: tint ? ink.tint : strong ? ink.strong : ink.base,
        } as ViewStyle,
        animated,
        style,
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}

const TEXT_WIDTHS = ["94%", "81%", "68%", "88%", "57%"];

export function SkeletonText({
  lines = 3,
  widths,
  lineHeight = 12,
  gap = 8,
  style,
}: {
  lines?: number;
  widths?: (number | string)[];
  lineHeight?: number;
  gap?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const pattern = widths ?? TEXT_WIDTHS;
  return (
    <View style={[{ gap }, style]}>
      {Array.from({ length: lines }, (_, i) => (
        <SkeletonBox key={i} width={pattern[i % pattern.length]} height={lineHeight} radius={lineHeight / 2} />
      ))}
    </View>
  );
}

export function SkeletonAvatar({ size = 44, radius, style }: { size?: number; radius?: number; style?: StyleProp<ViewStyle> }) {
  return <SkeletonBox width={size} height={size} radius={radius ?? size / 2} tint style={style} />;
}

export function SkeletonButton({ width = 112, height = 40, radius = RADIUS.md, style }: { width?: number | string; height?: number; radius?: number; style?: StyleProp<ViewStyle> }) {
  return <SkeletonBox width={width} height={height} radius={radius} strong style={style} />;
}

export function SkeletonImage({ height, aspectRatio, radius = RADIUS.lg, style }: { height?: number; aspectRatio?: number; radius?: number; style?: StyleProp<ViewStyle> }) {
  return <SkeletonBox height={height ?? 180} radius={radius} style={[aspectRatio ? { aspectRatio } : { width: "100%" }, style]} />;
}

/** Card shell with the real card's padding/radius but NO blur - cheap depth. */
export function SkeletonCard({ children, pad = 14, radius = RADIUS.xl, style }: { children?: React.ReactNode; pad?: number; radius?: number; style?: StyleProp<ViewStyle> }) {
  const ink = skeletonInk();
  return (
    <View style={[{ backgroundColor: ink.card, borderRadius: radius, padding: pad, overflow: "hidden" }, style]}>{children}</View>
  );
}

export function SkeletonList({ count, gap = 12, renderRow, style }: { count: number; gap?: number; renderRow: (index: number) => React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ gap }, style]}>{Array.from({ length: count }, (_, i) => renderRow(i))}</View>;
}

/** Full-bleed placeholder canvas: theme background, safe-area aware via parent Screen. */
export function SkeletonScreen({ children, style }: { children?: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const ink = skeletonInk();
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: ink.canvas }, style]}>
      <SkeletonPulseProvider>{children}</SkeletonPulseProvider>
    </View>
  );
}

/** Section-scoped provider for partial skeletons inside an otherwise-ready screen. */
export function SkeletonRegion({ children, style, gap = 12, pad = 16 }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; gap?: number; pad?: number }) {
  return (
    <View style={[{ gap, padding: pad }, style]}>
      <SkeletonPulseProvider>{children}</SkeletonPulseProvider>
    </View>
  );
}


