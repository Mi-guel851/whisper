import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { GLASS, useStyles } from "@/lib/theme";
import { AUTH, AUTH_SHADOW } from "./tokens";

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
 *                                                 → the violet sheen painted at the top
 *   the 1px light along the top edge              → the hairline
 *   the card's lift                               → the purple drop shadow
 *
 * Blur is what makes it read as glass rather than as a dark rectangle, so it is
 * on by default; on the Android versions expo-blur cannot blur, the fill and the
 * sheen carry the material on their own and nothing else changes. `noBlur` is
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
  noShadow?: boolean;
  noBlur?: boolean;
  /** The violet wash at the top of the panel. */
  sheen?: boolean;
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
  noShadow = false,
  noBlur = false,
  sheen = true,
}: GlassCardProps) {
  const styles = useStyles(makeStyles);
  const isDark = GLASS.tint === "dark";

  const fill = background ?? (isDark ? AUTH.glass : "rgba(255,255,255,0.72)");
  const border = borderColor ?? (isDark ? AUTH.glassBorder : "rgba(22,23,44,0.09)");
  const blurTint = tint ?? (isDark ? "dark" : "light");

  return (
    <View
      style={[
        !noShadow && (isDark ? AUTH_SHADOW : styles.shadowLight),
        { borderRadius: radius },
        style,
      ]}
    >
      <BlurView
        intensity={noBlur ? 0 : intensity}
        experimentalBlurMethod={BLUR_METHOD}
        tint={blurTint}
        style={[
          styles.panel,
          {
            borderRadius: radius,
            backgroundColor: fill,
            borderColor: noBorder ? "transparent" : border,
            borderWidth: noBorder ? 0 : 1,
          },
        ]}
      >
        {sheen ? (
          <>
            {/* The violet wash the site paints at 50% 0% — the panel's own light
                source, and what stops the glass reading as flat. */}
            <LinearGradient
              pointerEvents="none"
              colors={[isDark ? AUTH.sheen : "rgba(109,63,224,0.10)", "rgba(139,92,246,0)"]}
              start={{ x: 0.5, y: 0 }}
              end={{ x: 0.5, y: 1 }}
              style={styles.sheen}
            />
            {/* One pixel of light along the top edge: the highlight that says
                "this is a surface, not a colour". */}
            <View pointerEvents="none" style={[styles.hairline, { borderRadius: radius }]} />
          </>
        ) : null}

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
      </BlurView>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    panel: {
      overflow: "hidden",
    },
    sheen: {
      ...StyleSheet.absoluteFillObject,
      opacity: 0.9,
    },
    hairline: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: 1,
      backgroundColor: AUTH.hairline,
    },
    shadowLight: {
      shadowColor: AUTH.violet,
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.14,
      shadowRadius: 22,
      elevation: 3,
    },
  });
