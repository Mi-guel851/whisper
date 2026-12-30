import { SPRINGS } from "@/lib/springs";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { vibrate } from "@/lib/haptics";
import { COLORS, FLAT_CONTROL, FLAT_TEXT, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, authPillShadow, useStyles } from "@/lib/theme";
import { useAuthChrome } from "@/lib/useAuthChrome";
import { AuthIcon, authIconForIon } from "./AuthIcons";
import { GoogleMark } from "./GoogleMark";
import { AUTH } from "./tokens";
import { useReducedMotion } from "./useReducedMotion";
import { Spinner } from "@/components/Spinner";

/**
 * AUTH BUTTON — the three controls an auth screen is allowed to have.
 *
 *   `gradient`  the primary CTA. Redesign mockup ramp #06b6d4→#8b5cf6
 *               horizontal on the solid dark material (brand ramp on light),
 *               56 tall pill, white bold ink, violet cast shadow.
 *   `google`    "Continue with Google". White pill, dark ink, brand `G`,
 *               hairline divider — web `.auth-google` (glass on light).
 *   `ghost`     the secondary door: transparent, 1.5pt outline at
 *               rgba(255,255,255,0.22) on dark.
 */

export type AuthButtonVariant = "gradient" | "google" | "ghost";

type AuthButtonProps = {
  label: string;
  onPress: () => void;
  variant?: AuthButtonVariant;
  loading?: boolean;
  loadingLabel?: string;
  disabled?: boolean;
  icon?: keyof typeof Ionicons.glyphMap;
  /** Gradient CTA that leads with the Google mark and a hairline, as on Create Account. */
  googleMark?: boolean;
  /** Icon-only Google tile, as on the login secondary row. The label stays the accessible name. */
  compact?: boolean;
  height?: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityHint?: string;
};

export function AuthButton({
  label,
  onPress,
  variant = "gradient",
  loading = false,
  loadingLabel,
  disabled = false,
  icon,
  googleMark = false,
  compact = false,
  height = AUTH.controlHeight,
  // Like web --radius-full: stay a pill when accessibility text increases height.
  radius = 999,
  style,
  contentStyle,
  accessibilityLabel,
  accessibilityHint,
}: AuthButtonProps) {
  const styles = useStyles(makeStyles);
  const chrome = useAuthChrome();
  const reduced = useReducedMotion();
  const press = useRef(new Animated.Value(0)).current;
  const inactive = disabled || loading;

  useEffect(() => {
    if (inactive) press.setValue(0);
  }, [inactive, press]);

  const scale = press.interpolate({ inputRange: [0, 1], outputRange: [1, 1] });
  const overlay = press.interpolate({ inputRange: [0, 1], outputRange: [0, reduced ? 0 : 0.12] });

  const pressIn = () => {
    Animated.spring(press, { ...SPRINGS.snappy, toValue: 1, useNativeDriver: true }).start();
  };
  const pressOut = () => {
    Animated.spring(press, { ...SPRINGS.snappy, toValue: 0, useNativeDriver: true }).start();
  };

  const isGoogle = variant === "google";
  /* Auth sits on an always-dark ground. Ghost ink is white, and a disabled
     primary keeps the brand ramp at reduced opacity — the web's
     `.auth-submit:disabled` — rather than swapping to a grey slab. */
  const textColor = variant === "ghost" ? AUTH.textOnAuth : variant === "google" ? AUTH.googleText : chrome.solid ? chrome.ctaText : COLORS.contrast;
  const spinnerColor = isGoogle ? AUTH.googleText : textColor;

  const fill =
    variant === "google" ? (
      <LinearGradient colors={chrome.solid ? [chrome.googleBackground, chrome.googleBackground] : ["rgba(255,255,255,0.08)", "rgba(255,255,255,0.025)"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.fill, styles.google, chrome.solid && styles.googleSolid, compact && styles.googleCompact, { minHeight: height, borderRadius: radius }, contentStyle, FLAT_CONTROL]}>
        {loading ? <Spinner size="small" color={spinnerColor} /> : <GoogleMark size={compact ? 22 : 20} />}
        {!loading && !compact ? <View style={[styles.googleSep, chrome.solid && styles.googleSepSolid]} /> : null}
        {!loading && !compact ? (
          <Text style={[styles.label, styles.googleLabel, { color: AUTH.googleText }]}>
            {label}
          </Text>
        ) : null}
      </LinearGradient>
    ) : variant === "ghost" ? (
      <LinearGradient colors={chrome.solid ? ["transparent", "transparent"] : ["rgba(255,255,255,0.08)", "rgba(255,255,255,0.025)"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.fill, styles.ghost, chrome.solid && { borderWidth: 1.5, borderColor: chrome.secondaryBorder }, { minHeight: height, borderRadius: radius }, contentStyle, FLAT_CONTROL]}>
        {loading ? (
          <Spinner size="small" color={spinnerColor} />
        ) : (
          <>
            {icon && authIconForIon(icon) ? (
              <AuthIcon name={authIconForIon(icon)!} size={18} color="rgba(214,208,235,0.85)" />
            ) : icon ? (
              <Ionicons name={icon} size={17} color={textColor} />
            ) : null}
            <Text style={[styles.label, styles.ghostLabel, { color: textColor }]}>
              {label}
            </Text>
          </>
        )}
        <Animated.View pointerEvents="none" style={[styles.overlay, { borderRadius: radius, opacity: overlay }]} />
      </LinearGradient>
    ) : (
      <LinearGradient
        colors={chrome.solid ? [...chrome.ctaColors] : GRADIENT_COLORS}
        start={chrome.solid ? { x: 0, y: 0.5 } : GRADIENT_START}
        end={chrome.solid ? { x: 1, y: 0.5 } : GRADIENT_END}
        style={[styles.fill, { minHeight: height, borderRadius: radius }, contentStyle, FLAT_CONTROL]}
      >
        {loading ? (
          <>
            <Spinner size="small" color={spinnerColor} />
            {loadingLabel ? <Text style={[styles.label, styles.primaryLabel, { color: textColor }]}>{loadingLabel}</Text> : null}
          </>
        ) : (
          <>
            {googleMark ? <GoogleMark size={20} /> : null}
            {googleMark ? <View style={[styles.googleSep, styles.sepOnFill]} /> : null}
            <Text style={[styles.label, styles.primaryLabel, { color: textColor }, FLAT_TEXT]}>
              {label}
            </Text>
            {icon && authIconForIon(icon) ? (
              <AuthIcon name={authIconForIon(icon)!} size={18} color={textColor} />
            ) : icon ? (
              <Ionicons name={icon} size={18} color={COLORS.contrast} />
            ) : null}
          </>
        )}
        <Animated.View pointerEvents="none" style={[styles.overlay, { borderRadius: radius, opacity: overlay }]} />
      </LinearGradient>
    );

  return (
    <Animated.View
      style={[
        styles.host,
        inactive && styles.inactive,
        { transform: [{ scale }] },
        style,
        FLAT_CONTROL,
        chrome.solid && !inactive && variant !== "ghost" ? authPillShadow(variant === "google" ? "google" : "primary") : null,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityHint={accessibilityHint}
        accessibilityState={{ disabled: inactive, busy: loading }}
        disabled={inactive}
        onPressIn={pressIn}
        onPressOut={pressOut}
        onPress={() => {
          vibrate("tap");
          onPress();
        }}
      >
        {fill}
      </Pressable>
    </Animated.View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    host: {
      width: "100%",
      borderRadius: AUTH.controlRadius,
    },
    inactive: { opacity: 0.55 },
    fill: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 24,
      paddingVertical: 16,
      overflow: "hidden",
    },
    google: {
      gap: 12,
      paddingHorizontal: 20,
      paddingVertical: 13.6,
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.14)",
    },
    googleSolid: { borderColor: "transparent" },
    googleSepSolid: { backgroundColor: "rgba(17,17,22,0.18)" },
    googleSep: {
      width: 1,
      height: 24,
      backgroundColor: "rgba(255,255,255,0.25)",
    },
    sepOnFill: {
      backgroundColor: "rgba(255,255,255,0.55)",
      height: 22,
    },
    /* `.auth-secondary-row .auth-google-mark` is 3.75rem, not a 64-wide tile. */
    googleCompact: {
      width: 60,
      paddingHorizontal: 0,
    },
    ghost: {
      paddingHorizontal: 16,
      paddingVertical: 13.6,
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.14)",
    },
    label: {
      fontSize: 16,
      textAlign: "center",
      flexShrink: 1,
    },
    primaryLabel: { fontWeight: "700" },
    googleLabel: { fontWeight: "700", color: AUTH.googleText },
    ghostLabel: { fontWeight: "700" },
    overlay: {
      ...StyleSheet.absoluteFill,
      backgroundColor: "#000000",
    },
  });
