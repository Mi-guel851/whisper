import { usePopupChrome, borderlessPopupStyle } from "@/lib/popupChrome";
import { usePathname } from "expo-router";
import { allowsCardGlass } from "@/lib/glassBudget";
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  View,
  type ColorValue,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from "react-native";
import { useEffect, useState, type ReactNode } from "react";
import {
  GlassContainer as NativeGlassContainer,
  GlassView as NativeGlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
  type GlassContainerProps as NativeGlassContainerProps,
  type GlassViewProps,
} from "expo-glass-effect";

import { COLORS, GLASS, GLASS_LEVELS, useStyles } from "@/lib/theme";
import { BLUR_METHOD, BLUR_REDUCTION } from "@/lib/blur";
import { BlurView, type BlurViewProps } from "@/lib/safeBlur";
import { GLASS_EFFECT_TINTS } from "./tokens";

/**
 * Shared material boundary for native glass.
 *
 * `tint` is a cheap, theme-aware translucent View for repeated rows and small
 * controls. `frost` opts into Expo Blur for a single visible surface. `liquid`
 * uses Apple's native Liquid Glass only when SDK 57 reports both the component
 * and runtime API are available; otherwise it falls back to sampled Expo Blur
 * (or a solid, legible tint when reduced transparency is enabled / no Android
 * blur target is available).
 *
 * Keep `tint` as the default: callers have to make a deliberate choice before
 * adding another live backdrop effect to a list or screen.
 */
export type GlassMaterial = "tint" | "frost" | "liquid";
export type GlassLevel = "subtle" | "medium" | "strong";

let nativeGlassAvailable: boolean | undefined;

function supportsNativeLiquidGlass(): boolean {
  if (Platform.OS !== "ios") return false;
  if (nativeGlassAvailable !== undefined) return nativeGlassAvailable;

  try {
    nativeGlassAvailable = isGlassEffectAPIAvailable() && isLiquidGlassAvailable();
  } catch (error) {
    nativeGlassAvailable = false;
    console.warn("[glass] Native Liquid Glass is unavailable; using the platform fallback.", error);
  }

  return nativeGlassAvailable;
}

function useReducedTransparency(enabled: boolean): boolean {
  const [reduced, setReduced] = useState(enabled && Platform.OS === "ios");

  useEffect(() => {
    if (!enabled || Platform.OS !== "ios") return;
    let mounted = true;
    let eventReceived = false;
    const subscription = AccessibilityInfo.addEventListener("reduceTransparencyChanged", (value) => {
      eventReceived = true;
      if (mounted) setReduced(value);
    });

    void AccessibilityInfo.isReduceTransparencyEnabled().then(
      (value) => {
        if (mounted && !eventReceived) setReduced(value);
      },
      (error: unknown) => {
        if (mounted) {
          // A failed accessibility query takes the conservative, opaque path.
          setReduced(true);
          console.warn("[glass] Could not read Reduce Transparency; using a solid surface.", error);
        }
      },
    );

    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [enabled]);

  return reduced;
}

export type GlassSurfaceProps = Omit<ViewProps, "style"> & {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  material?: GlassMaterial;
  /** Reserved for the persistent navigation dock. */
  allowLiveBlur?: boolean;
  level?: GlassLevel;
  intensity?: number;
  blurReductionFactor?: number;
  blurMethod?: BlurViewProps["blurMethod"];
  blurTarget?: BlurViewProps["blurTarget"];
  tint?: BlurViewProps["tint"];
  tintColor?: ColorValue;
  glassEffectStyle?: GlassViewProps["glassEffectStyle"];
  isInteractive?: boolean;
};

export function GlassSurface({
  children,
  style,
  material = "tint",
  allowLiveBlur = false,
  level = "medium",
  intensity = GLASS_LEVELS[level].blurIntensity,
  blurReductionFactor = BLUR_REDUCTION,
  blurMethod = BLUR_METHOD,
  blurTarget,
  tint = GLASS.tint,
  tintColor,
  glassEffectStyle = "regular",
  isInteractive = false,
  ...viewProps
}: GlassSurfaceProps) {
  const popup = usePopupChrome();
  if (popup) style = borderlessPopupStyle(style);
  const styles = useStyles(makeSurfaceStyles);
  const pathname = usePathname();
  const opaque = !allowLiveBlur && !allowsCardGlass(pathname);
  const nativeGlassReady = material === "liquid" && blurMethod !== "none" && supportsNativeLiquidGlass();
  const reduceTransparency = useReducedTransparency(true);

  if (opaque) {
    return <View {...viewProps} style={[style, styles.opaque]}>{children}</View>;
  }

  if (nativeGlassReady && !reduceTransparency) {
    return (
      <NativeGlassView
        {...viewProps}
        glassEffectStyle={glassEffectStyle}
        colorScheme={GLASS.tint}
        tintColor={tintColor ?? GLASS_EFFECT_TINTS[GLASS.tint]}
        isInteractive={isInteractive}
        style={style}
      >
        {children}
      </NativeGlassView>
    );
  }

  const canBlur = material !== "tint" && !reduceTransparency && Platform.OS !== "web";
  if (canBlur) {
    return (
      <BlurView
        {...viewProps}
        allowLiveBlur={allowLiveBlur}
        intensity={intensity}
        tint={tint}
        blurMethod={blurMethod}
        blurReductionFactor={blurReductionFactor}
        blurTarget={blurTarget}
        style={style}
      >
        {children}
      </BlurView>
    );
  }

  return (
    <View {...viewProps} style={[style, reduceTransparency && styles.opaque]}>
      {children}
    </View>
  );
}

const makeSurfaceStyles = () => StyleSheet.create({
  opaque: { backgroundColor: COLORS.surfaceSolid },
});

/**
 * Groups nearby native Liquid Glass surfaces on supported iOS versions. It is a
 * layout-only View on Android, older iOS and reduced-transparency devices.
 */
export function GlassContainer({
  children,
  spacing,
  style,
  ...viewProps
}: NativeGlassContainerProps) {
  const nativeGlassReady = supportsNativeLiquidGlass();
  const reduceTransparency = useReducedTransparency(true);

  if (nativeGlassReady && !reduceTransparency) {
    return (
      <NativeGlassContainer {...viewProps} spacing={spacing} style={style}>
        {children}
      </NativeGlassContainer>
    );
  }

  return (
    <View {...viewProps} style={style}>
      {children}
    </View>
  );
}

/** Small status/action pill: a static material, never a live blur in a list. */
export type GlassPillProps = Omit<
  GlassSurfaceProps,
  "material" | "level" | "intensity" | "blurReductionFactor" | "blurMethod" | "blurTarget" | "tintColor" | "glassEffectStyle" | "isInteractive"
>;

export function GlassPill({
  children,
  style,
  ...viewProps
}: GlassPillProps) {
  const styles = useStyles(makePillStyles);
  return (
    <GlassSurface
      {...viewProps}
      material="tint"
      level="subtle"
      style={[styles.pill, style]}
    >
      {children}
    </GlassSurface>
  );
}

const makePillStyles = () =>
  StyleSheet.create({
    pill: {
      minHeight: 26,
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 9,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: GLASS.tint === "dark"
        ? GLASS_LEVELS.subtle.backgroundDark
        : GLASS_LEVELS.subtle.backgroundLight,
    },
  });

