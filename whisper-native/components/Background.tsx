import React, { useEffect } from "react";
import { StyleSheet, View, type ViewProps } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { BLOBS, COLORS, FILLS, MOTION, RADIUS, useStyles } from "@/lib/theme";

/**
 * WHISPER NATIVE 2.0 — Premium Dark Glassmorphism Background
 * Spec §4 + §6 Performance-first glass
 *
 * Near-black with deep charcoal/navy undertones.
 * Two controlled ambient glows (cyan top, violet bottom) — not giant circles,
 * not random gradients. Subtle depth without clutter.
 * Performance: limited to 2 large gradient views, no animated blur.
 */

export function Background({ children, subtle = false }: { children?: React.ReactNode; subtle?: boolean }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.root} pointerEvents="none">
      {/* Base canvas is COLORS.background via parent — this adds the ambient washes */}
      <LinearGradient
        colors={[subtle ? "rgba(34,211,238,0.06)" : BLOBS[2], "transparent"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.glowTop}
      />
      <LinearGradient
        colors={[subtle ? "rgba(139,92,246,0.09)" : BLOBS[1], "transparent"]}
        start={{ x: 1, y: 1 }}
        end={{ x: 0, y: 0 }}
        style={styles.glowBottom}
      />
      {/* Very subtle centre violet haze for depth — low opacity, performance-safe */}
      {!subtle && <View style={styles.centreHaze} />}
      {children}
    </View>
  );
}

/**
 * Premium Splash Background — used during launch animation (§10)
 * Includes the orb/sweep affordance without expensive blur animation.
 */
export function SplashBackground() {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.root}>
      <View style={styles.splashBase} />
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
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withTiming(1, {
      duration,
      easing: Easing.out(Easing.cubic),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    ...StyleSheet.absoluteFillObject,
    backgroundColor: COLORS.background,
    overflow: "hidden",
  },
  glowTop: {
    position: "absolute",
    top: -140,
    left: -120,
    width: 360,
    height: 360,
    borderRadius: 180,
    opacity: 0.9,
  },
  glowBottom: {
    position: "absolute",
    bottom: -180,
    right: -140,
    width: 420,
    height: 420,
    borderRadius: 210,
    opacity: 0.85,
  },
  centreHaze: {
    position: "absolute",
    top: "38%",
    left: "22%",
    width: 280,
    height: 280,
    borderRadius: 140,
    backgroundColor: "rgba(139,92,246,0.035)",
  },
  splashBase: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: COLORS.background,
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
