import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useRef } from "react";
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { vibrate } from "@/lib/haptics";
import { COLORS, FLAT_CONTROL, FLAT_TEXT, GLASS, GRADIENT_COLORS, useStyles } from "@/lib/theme";
import { GradientText } from "@/components/GradientText";
import { GoogleMark } from "./GoogleMark";
import { AUTH } from "./tokens";
import { useReducedMotion } from "./useReducedMotion";
import { Spinner } from "@/components/Spinner";

/**
 * AUTH BUTTON — the three controls an auth screen is allowed to have.
 *
 *   `gradient`  the primary CTA. Sky blue → purple, 52 tall, radius 14,
 *               contrast-safe ink and no bloom or shadow in either theme.
 *   `google`    "Continue with Google". White with gradient ink, brand `G` on the
 *               left, 600 weight at 15 — the site's `.auth-google` exactly.
 *               White on a near-black card is deliberate: it is the most
 *               recognisable control on the screen and the one a first-run user
 *               is looking for.
 *   `ghost`     the secondary door ("Sign up with email"): a hairline outline at
 *               `rgba(255,255,255,0.15)`, text at 0.8.
 *
 * EVERY PRESS
 *
 *   - **haptics.** `vibrate("tap")` is this repo's wrapper for
 *     `Haptics.impactAsync(ImpactFeedbackStyle.Light)` — the light impact the
 *     brief asks for on iOS, the closest equivalent (CLOCK_TICK) on Android, and
 *     routed through the wrapper so the user's own haptics toggle in Settings is
 *     respected rather than overridden.
 *   - **press state.** 0.985 scale plus a darkening overlay, on the UI
 *     thread. Pressing never lights up the button or the label.
 *
 * EVERY REQUEST
 *
 *   - `loading` swaps the label for a contrast-safe `Spinner` — the text is
 *     hidden, not dimmed, because a button that still says "Login" while it
 *     works invites a second tap;
 *   - `disabled` is set on the `Pressable` itself, so a double-submit is
 *     impossible rather than merely ignored;
 *   - `accessibilityState` reports both, so VoiceOver/TalkBack say "busy".
 */

export type AuthButtonVariant = "gradient" | "google" | "ghost";

type AuthButtonProps = {
  label: string;
  onPress: () => void;
  variant?: AuthButtonVariant;
  loading?: boolean;
  disabled?: boolean;
  icon?: keyof typeof Ionicons.glyphMap;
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
  disabled = false,
  icon,
  height = AUTH.controlHeight,
  radius = AUTH.controlRadius,
  style,
  contentStyle,
  accessibilityLabel,
  accessibilityHint,
}: AuthButtonProps) {
  const styles = useStyles(makeStyles);
  const reduced = useReducedMotion();
  const press = useRef(new Animated.Value(0)).current;
  const inactive = disabled || loading;

  useEffect(() => {
    /* A button disabled mid-press (the request landed) must not stay squeezed. */
    if (inactive) press.setValue(0);
  }, [inactive, press]);

  const scale = press.interpolate({ inputRange: [0, 1], outputRange: [1, reduced ? 1 : 0.985] });
  const overlay = press.interpolate({ inputRange: [0, 1], outputRange: [0, reduced ? 0 : 0.12] });

  const pressIn = () => {
    Animated.timing(press, { toValue: 1, duration: 110, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  };
  const pressOut = () => {
    Animated.timing(press, { toValue: 0, duration: 180, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  };

  const isGoogle = variant === "google";
  const textColor = variant === "ghost" ? COLORS.textSoft : COLORS.contrast;
  const spinnerColor = isGoogle ? AUTH.googleText : textColor;

  const fill =
    variant === "google" ? (
      <View style={[styles.fill, styles.google, { height, borderRadius: radius }, contentStyle, FLAT_CONTROL]}>
        {loading ? <Spinner size="small" color={spinnerColor} /> : <GoogleMark size={20} />}
        {!loading ? (
          <GradientText style={[styles.label, styles.googleLabel]} numberOfLines={1} onLightSurface>
            {label}
          </GradientText>
        ) : null}
      </View>
    ) : variant === "ghost" ? (
      <View style={[styles.fill, styles.ghost, { height, borderRadius: radius }, contentStyle, FLAT_CONTROL]}>
        {loading ? (
          <Spinner size="small" color={spinnerColor} />
        ) : (
          <>
            {icon ? <Ionicons name={icon} size={17} color={textColor} /> : null}
            <GradientText style={[styles.label, styles.ghostLabel]} numberOfLines={1}>
              {label}
            </GradientText>
          </>
        )}
        <Animated.View pointerEvents="none" style={[styles.overlay, { borderRadius: radius, opacity: overlay }]} />
      </View>
    ) : (
      <LinearGradient
        colors={inactive ? ["#6B7280", "#4B5563"] : GRADIENT_COLORS}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={[styles.fill, { height, borderRadius: radius }, contentStyle, FLAT_CONTROL]}
      >
        {loading ? (
          <Spinner size="small" color={spinnerColor} />
        ) : (
          <>
            {icon ? <Ionicons name={icon} size={18} color={COLORS.contrast} /> : null}
            <Text style={[styles.label, styles.primaryLabel, { color: textColor }, FLAT_TEXT]} numberOfLines={1}>
              {label}
            </Text>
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
    inactive: { opacity: 0.6 },
    fill: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      paddingHorizontal: 18,
      overflow: "hidden",
    },
    google: {
      backgroundColor: AUTH.googleBackground,
    },
    ghost: {
      borderWidth: 1,
      borderColor: GLASS.borderStrong,
      backgroundColor: GLASS.buttonSecondary.bg,
    },
    label: {
      fontSize: AUTH.bodySize,
      flexShrink: 1,
    },
    primaryLabel: { fontWeight: "800", letterSpacing: 0.1 },
    googleLabel: { fontWeight: "600" },
    ghostLabel: { fontWeight: "600" },
    overlay: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "#000000", // subdued press feedback, no white flash
    },
  });
