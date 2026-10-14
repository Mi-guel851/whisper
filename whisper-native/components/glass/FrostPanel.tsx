import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import type { ReactNode } from "react";

import { GlassSurface, type GlassLevel, type GlassSurfaceProps } from "./GlassSurface";
import { BLUR_REDUCTION, BLUR_REDUCTION_LIST } from "@/lib/blur";
import { GLASS, GLASS_LEVELS, useStyles } from "@/lib/theme";

/**
 * Named liquid-glass containers for cards, rows, tiles and panels.
 *
 *   subtle       secondary tiles and small cards (stat tiles, rows, chips)
 *   regular      primary cards (link card, feature/support cards, search fields)
 *   prominent    one-per-screen chrome (hero, focused composer, dialogs)
 *   interactive  pressable glass controls; the press feedback lives in the caller
 *
 * Every variant is a real `BlurView` (via `GlassSurface`), so it frosts whatever
 * scrolls beneath it. Repeating list tiles use the list-tier blur reduction
 * (`BLUR_REDUCTION_LIST`) so a long list does not re-sample the window at full
 * resolution; a single hero uses the chrome tier. Under Reduce Transparency,
 * `GlassSurface` drops the blur and uses the opaque theme surface, so text
 * contrast never depends on the blur alone.
 */
export type FrostPanelVariant = "subtle" | "regular" | "prominent" | "interactive";

const VARIANT_LEVEL: Record<FrostPanelVariant, GlassLevel> = {
  subtle: "subtle",
  regular: "medium",
  prominent: "strong",
  interactive: "subtle",
};

export type FrostPanelProps = Omit<GlassSurfaceProps, "material" | "level" | "blurReductionFactor" | "intensity"> & {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  variant?: FrostPanelVariant;
  /** Use the chrome-tier blur for a single prominent surface. */
  chrome?: boolean;
};

export function FrostPanel({ children, style, variant = "regular", chrome = false, ...rest }: FrostPanelProps) {
  const styles = useStyles(makeStyles);
  const level = VARIANT_LEVEL[variant];
  return (
    <GlassSurface
      {...rest}
      material="frost"
      level={level}
      intensity={GLASS_LEVELS[level].blurIntensity}
      blurReductionFactor={chrome ? BLUR_REDUCTION : BLUR_REDUCTION_LIST}
      isInteractive={variant === "interactive"}
      style={[styles.panel, variant === "subtle" && styles.subtle, style]}
    >
      {children}
    </GlassSurface>
  );
}

/** Fill and rim for glass that is not wrapped in a blur (e.g. a Pressable). */
export function frostFill(variant: FrostPanelVariant = "regular"): ViewStyle {
  return {
    backgroundColor: variant === "subtle" ? GLASS_LEVELS.subtle.backgroundDark : GLASS.card.bg,
    borderColor: GLASS.card.border,
    borderWidth: StyleSheet.hairlineWidth * 2,
  };
}

const makeStyles = () =>
  StyleSheet.create({
    panel: {
      backgroundColor: GLASS.card.bg,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: GLASS.card.border,
      overflow: "hidden",
    },
    subtle: {
      backgroundColor: GLASS.tint === "dark" ? GLASS_LEVELS.subtle.backgroundDark : GLASS_LEVELS.subtle.backgroundLight,
    },
  });
