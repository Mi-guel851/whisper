import React, { useEffect } from "react";
import { StyleSheet, View, type ViewProps } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Defs, LinearGradient as SvgLinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from "react-native-reanimated";

import { COLORS, FILLS, MOTION, RADIUS, useStyles } from "@/lib/theme";
import { useReducedMotion } from "./ui/useReducedMotion";

/**
 * Whisper's shared app canvas.
 *
 * This is the native counterpart of the web app's fixed `body::before` layer:
 * a vertical theme canvas with three large ambient radial washes. Keeping this
 * in one component means every native screen, modal shell, and safe-area gutter
 * gets the same backdrop instead of a collection of almost-black substitutes.
 * The percentages intentionally mirror the web layer:
 *
 *   purple at 8% / -8%     cyan at 96% / 4%
 *   pink at 50% / 108%     background → surface vertically
 *
 * It is static and compositor-friendly: no animated blur and no per-frame
 * repaint while a list scrolls. Glass surfaces above it still use BlurView.
 */
export function Background({ children, subtle = false }: { children?: React.ReactNode; subtle?: boolean }) {
  const styles = useStyles(makeStyles);
  const washOpacity = subtle ? 0.55 : 1;

  return (
    <View style={styles.root} pointerEvents="none">
      <Svg width="100%" height="100%" style={styles.canvas} preserveAspectRatio="none">
        <Defs>
          {/* The web app's `linear-gradient(180deg, --theme-bg, --theme-surface)`. */}
          <SvgLinearGradient id="whisper-canvas-base" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor={COLORS.background} stopOpacity={1} />
            <Stop offset="100%" stopColor={COLORS.surface} stopOpacity={1} />
          </SvgLinearGradient>

          {/* Large ellipses approximate the web CSS radial-gradient dimensions
              while remaining responsive on phones and tablets. */}
          <RadialGradient id="whisper-canvas-purple" cx="8%" cy="-8%" rx="145%" ry="92%" fx="8%" fy="-8%">
            <Stop offset="0%" stopColor={COLORS.violet} stopOpacity={0.16 * washOpacity} />
            <Stop offset="70%" stopColor={COLORS.violet} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="whisper-canvas-cyan" cx="96%" cy="4%" rx="125%" ry="82%" fx="96%" fy="4%">
            <Stop offset="0%" stopColor={COLORS.cyan} stopOpacity={0.12 * washOpacity} />
            <Stop offset="70%" stopColor={COLORS.cyan} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="whisper-canvas-pink" cx="50%" cy="108%" rx="138%" ry="92%" fx="50%" fy="108%">
            <Stop offset="0%" stopColor={COLORS.pink} stopOpacity={0.1 * washOpacity} />
            <Stop offset="70%" stopColor={COLORS.pink} stopOpacity={0} />
          </RadialGradient>
        </Defs>

        <Rect width="100%" height="100%" fill="url(#whisper-canvas-base)" />
        <Rect width="100%" height="100%" fill="url(#whisper-canvas-purple)" />
        <Rect width="100%" height="100%" fill="url(#whisper-canvas-cyan)" />
        <Rect width="100%" height="100%" fill="url(#whisper-canvas-pink)" />
      </Svg>
      {children}
    </View>
  );
}

/**
 * Premium Splash Background — used during launch animation (§10).
 * It shares the web-parity canvas and adds a restrained launch wash without
 * changing the app's actual backdrop once navigation is ready.
 */
export function SplashBackground() {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.root}>
      <Background subtle />
      <LinearGradient
        colors={["rgba(34,211,238,0.10)", "transparent", "rgba(168,85,247,0.14)"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.splashGlow}
      />
    </View>
  );
}

export function FadeIn({
  children,
  delay = 0,
  distance = 10,
  duration = MOTION.base,
  style,
  ...rest
}: ViewProps & {
  children: React.ReactNode;
  delay?: number;
  distance?: number;
  duration?: number;
}) {
  const reduced = useReducedMotion();
  /* Starts at 1 for a person who asked the OS for no motion, and at 0 only for
     everyone else. Both halves matter: the 0 is what an entrance needs, and it is
     also the one number in this file that can hide a whole screen — see the
     rescue pass below. */
  const progress = useSharedValue(reduced ? 1 : 0);

  useEffect(() => {
    if (reduced) {
      progress.value = 1;
      return;
    }
    /* `delay` was accepted as a prop and silently ignored — every staggered
       caller (GrowthBook, the paywall sheets) thought it was arriving late. */
    progress.value = withDelay(
      delay,
      withTiming(1, {
        duration,
        easing: Easing.out(Easing.cubic),
      })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced, delay]);

  /* THE RESCUE PASS — the fix for "selecting a route renders me a completely
     blank screen". An animation only exists once the UI thread takes the update,
     so a screen mounted while the app is backgrounded, or in the one frame where
     a cold tab starves the JS thread, never had its `withTiming` committed.
     `useSharedValue(0)` then means the tree mounted, laid out and is animating to
     nothing, forever: the ground, the dock and the FAB paint and the content does
     not, because content is the only layer gated on this value
     (components/Screen.tsx). Re-targeting costs nothing when the first pass landed
     (1 → 1 animates nothing) and is the only thing that can save it when it did
     not. Screens that are visible again after a background sojourn used to rely
     on a `visibilitychange` handler that no longer existed here; this covers that
     case too, without a listener. */
  useEffect(() => {
    if (reduced) return;
    const timer = setTimeout(() => {
      progress.value = withTiming(1, { duration, easing: Easing.out(Easing.cubic) });
    }, delay + duration + 240);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced, delay, duration]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * distance }],
  }));

  return (
    <Animated.View style={[style, animatedStyle]} {...rest}>
      {children}
    </Animated.View>
  );
}

export function Surface({ children, style, ...rest }: ViewProps & { children: React.ReactNode }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.surface, style]} {...rest}>
      {children}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFill,
    backgroundColor: COLORS.background,
    overflow: "hidden",
  },
  canvas: {
    ...StyleSheet.absoluteFill,
  },
  splashGlow: {
    position: "absolute",
    top: -80,
    left: -60,
    right: -60,
    height: 420,
    borderRadius: 220,
  },
  surface: {
    backgroundColor: FILLS[1],
    borderRadius: RADIUS.md,
  },
});
