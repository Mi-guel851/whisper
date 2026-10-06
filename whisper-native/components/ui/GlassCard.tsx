import { BlurView } from "expo-blur";
import { BLUR_METHOD, BLUR_REDUCTION } from "@/lib/blur";
import React from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { FLAT_CONTROL, GLASS, useStyles } from "@/lib/theme";
import { AUTH } from "./tokens";

/**
 * GLASS CARD — the liquid-glass panel every auth form sits on.
 *
 * The site's `.auth-card-inner`, in native parts:
 *
 *   `backdrop-filter: blur(40px) saturate(180%)`  → `BlurView intensity={40} tint="dark"`
 *   `linear-gradient(165deg, rgba(30,22,48,.92), rgba(10,6,18,.96))`
 *                                                 → `rgba(20,12,40,0.7)` over EdgeGlow's
 *                                                   `rgba(15,10,30,0.85)` backdrop
 *   `radial-gradient(circle at 50% 0%, rgba(139,92,246,.16), transparent 60%)`
 *                                                 → glass fill and border only; the violet sheen is retired
 *   the 1px light along the top edge              → the hairline
 *   card separation                               → the fill and a quiet hairline, never a shadow
 *
 * Blur is what makes it read as glass rather than as a dark rectangle, so it is
 * on by default; on the Android versions expo-blur cannot blur, the fill and the
 * `noBlur` is
 * there for a screen that stacks several cards and wants the fill only.
 *
 * Pair it with `<EdgeGlow>` *outside* — the rim light travels around this panel,
 * it is not drawn by it:
 *
 * ```tsx
 * <EdgeGlow>
 *   <GlassCard>{children}</GlassCard>
 * </EdgeGlow>
 * ```
 */

type GlassCardProps = {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Applied to the padded content box rather than the panel. */
  contentStyle?: StyleProp<ViewStyle>;
  radius?: number;
  /** Inner content padding — 28 by default, the auth card's own measure. */
  padding?: number;
  /** Overrides `padding` on one axis. The site's auth card is 28 vertical / 20
      horizontal on a phone (`@media (max-width: 640px)`), which is what these
      two are for: a 320pt-wide screen loses 56pt to padding at 28 all round. */
  paddingHorizontal?: number;
  paddingVertical?: number;
  intensity?: number;
  tint?: "dark" | "light" | "default";
  background?: string;
  borderColor?: string;
  noBorder?: boolean;
  /** @deprecated Cards have no shadow in either theme. Kept for callers. */
  noShadow?: boolean;
  noBlur?: boolean;
  /** The violet wash at the top of the panel. */
};

export function GlassCard({
  children,
  style,
  contentStyle,
  radius = AUTH.radius,
  padding = AUTH.glassPadding,
  paddingHorizontal,
  paddingVertical,
  intensity = AUTH.glassBlur,
  tint,
  background,
  borderColor,
  noBorder = false,
  noBlur = false,
}: GlassCardProps) {
  const styles = useStyles(makeStyles);
  const isDark = GLASS.tint === "dark";

  const fill = background ?? (isDark ? AUTH.glass : "rgba(255,255,255,0.72)");
  const border = borderColor ?? (isDark ? AUTH.glassBorder : "rgba(22,23,44,0.09)");
  const blurTint = tint ?? (isDark ? "dark" : "light");

  /* With the app-wide blur policy at "none", expo-blur's own docs say the
     Android BlurView "falls back to a semi-transparent view" — i.e. exactly
     the View below. Rendering the plain View directly keeps the identical
     look without mounting expo-blur's native surface, which on a signed-out
     first launch is first touched on the signup card. Real blur (iOS dock,
     a future per-surface opt-in) still goes through BlurView. */
  const blurOff = BLUR_METHOD === "none" || noBlur;

  const panelStyle = [
    styles.panel,
    {
      borderRadius: radius,
      backgroundColor: fill,
      borderColor: noBorder ? "transparent" : border,
      borderWidth: noBorder ? 0 : 1,
    },
  ];

  const content = (
    <View
      style={[
        { padding },
        paddingHorizontal !== undefined && { paddingHorizontal },
        paddingVertical !== undefined && { paddingVertical },
        contentStyle,
      ]}
    >
      {children}
    </View>
  );

  return (
    <View
      style={[{ borderRadius: radius }, style, FLAT_CONTROL]}
    >
      {blurOff ? (
        <View style={panelStyle}>
          {/* The violet sheen and top edge-light are retired: glass reads by its
              fill and border now — no painted light anywhere on native. */}
          {content}
        </View>
      ) : (
        <BlurView
          intensity={intensity}
          experimentalBlurMethod={BLUR_METHOD}
          blurReductionFactor={BLUR_REDUCTION}
          tint={blurTint}
          style={panelStyle}
        >
          {content}
        </BlurView>
      )}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    panel: {
      overflow: "hidden",
    },
  });
