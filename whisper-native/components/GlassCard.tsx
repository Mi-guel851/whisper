import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import React from "react";
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { COLORS, GLASS, GLASS_LEVELS, RADIUS, SHADOWS, useStyles } from "@/lib/theme";
import { EdgeGlow } from "@/components/ui/EdgeGlow";

/**
 * WHISPER NATIVE 2.0 — Glass Design System (§5, §6, §7)
 * Three intentional levels + performance-aware fallbacks.
 *
 * LEVEL 1 — SUBTLE: Headers, navigation, small controls, inputs
 *   High transparency, low/moderate blur, thin border, minimal shadow
 * LEVEL 2 — MEDIUM: Cards, hero, feed posts, profile panels (DEFAULT)
 *   Medium opacity, medium blur, subtle highlight, controlled depth
 * LEVEL 3 — STRONG: Modals, bottom sheets, popups, call overlays
 *   Higher opacity, stronger blur, strong separation, accessible contrast
 *
 * Performance: blur regions limited, no continuous blur animation,
 * reusable primitives, static translucent fallback when blur unavailable.
 */

type GlassLevel = "subtle" | "medium" | "strong";

interface GlassCardProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  level?: GlassLevel;
  radius?: number;
  padded?: boolean;
  padding?: number;
  noBorder?: boolean;
  noShadow?: boolean;
  edgeLight?: boolean;
}

function resolveGlass(level: GlassLevel) {
  const cfg = GLASS_LEVELS[level];
  return {
    intensity: cfg.blurIntensity,
    background: COLORS.background === "#050508" || COLORS.background === "#000000" ? cfg.backgroundDark : cfg.backgroundLight,
    border: COLORS.background === "#050508" || COLORS.background === "#000000" ? cfg.borderDark : cfg.borderLight,
  };
}

export function GlassCard({ children, style, level = "medium", radius = RADIUS.xl, padded = true, padding, noBorder = false, noShadow = false, edgeLight = true }: GlassCardProps) {
  const styles = useStyles(makeStyles);
  const glass = resolveGlass(level);

  const isSubtle = level === "subtle";
  const shadow = noShadow
    ? undefined
    : isSubtle
      ? SHADOWS.soft
      : level === "strong"
        ? SHADOWS.strong
        : SHADOWS.medium;

  // Android fallback: BlurView may be unsupported on older devices — the fill alone remains premium
  const blurSupported = Platform.OS === "ios" || Platform.OS === "android";

  const card = (
    <View style={[!noShadow && shadow, { borderRadius: radius }, style]}>
      <BlurView
        intensity={blurSupported ? glass.intensity : 0}
        experimentalBlurMethod={BLUR_METHOD}
        tint={GLASS.tint}
        style={[
          styles.blur,
          {
            borderRadius: radius,
            backgroundColor: glass.background,
            borderColor: noBorder ? "transparent" : glass.border,
          },
        ]}
      >
        {/* Subtle top sheen — the highlight that reads as glass */}
        {!isSubtle && <View style={[styles.sheen, { borderRadius: radius }]} />}
        <View style={padded ? [styles.padded, padding !== undefined && { padding }] : undefined}>{children}</View>
      </BlurView>
    </View>
  );

  if (!edgeLight) return card;

  return (
    <EdgeGlow
      radius={radius}
      intensity={isSubtle ? 0.38 : level === "strong" ? 0.62 : 0.5}
      bloom={level !== "subtle"}
      duration={level === "strong" ? 5200 : 6800}
    >
      {card}
    </EdgeGlow>
  );
}

export function GlassRow({ children, style, radius = RADIUS.lg, level = "subtle" as GlassLevel }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; radius?: number; level?: GlassLevel }) {
  const styles = useStyles(makeStyles);
  const glass = resolveGlass(level);
  return (
    <BlurView
      intensity={glass.intensity}
      experimentalBlurMethod={BLUR_METHOD}
        tint={GLASS.tint}
      style={[
        styles.blur,
        {
          borderRadius: radius,
          backgroundColor: glass.background,
          borderColor: glass.border,
        },
        style,
      ]}
    >
      {children}
    </BlurView>
  );
}

/** LEVEL 1 — for headers, navigation, inputs */
export function GlassHeader({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <GlassCard level="subtle" radius={RADIUS.lg} padded={false} style={style}>
      {children}
    </GlassCard>
  );
}

/** LEVEL 3 — for modals, sheets, overlays */
export function GlassPanel({ children, style, radius = RADIUS.xxl }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; radius?: number }) {
  return (
    <GlassCard level="strong" radius={radius} style={style}>
      {children}
    </GlassCard>
  );
}

/** Inline divider that respects glass hairline */
export function GlassDivider({ style }: { style?: StyleProp<ViewStyle> }) {
  const styles = useStyles(makeStyles);
  return <View style={[styles.divider, style]} />;
}

/** Skeleton that resembles the final glass card */
export function GlassSkeleton({ height = 88, radius = RADIUS.xl, style }: { height?: number; radius?: number; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles(makeStyles);
  return <View style={[styles.skeleton, { height, borderRadius: radius }, style]} />;
}

const makeStyles = () => StyleSheet.create({
  blur: {
    borderWidth: 1,
    overflow: "hidden",
  },
  padded: { padding: 16 },
  sheen: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: "rgba(255,255,255,0.07)",
    opacity: 0.9,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.border,
    opacity: 0.9,
  },
  skeleton: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    overflow: "hidden",
  },
});
