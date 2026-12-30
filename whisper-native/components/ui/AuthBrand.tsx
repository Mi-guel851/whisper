import { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import MaskedView from "@react-native-masked-view/masked-view";
import { LinearGradient } from "expo-linear-gradient";

import { BrandMark } from "@/components/Logo";
import { AUTH } from "./tokens";
import { COLORS, GRADIENT_COLORS, useStyles } from "@/lib/theme";
import { useOnAuthSurface } from "./AuthGlass";
import { useAuthChrome } from "@/lib/useAuthChrome";
import { useReducedMotion } from "./useReducedMotion";

/**
 * AUTH BRAND — the compact lockup inside the shared auth glass card.
 *
 * The web auth shell draws the brand mark itself above the 22px wordmark — no
 * tile, no dark inset, no gradient behind it (2026-12-28). `compact` is the
 * default so a screen cannot accidentally bring back the old native-only
 * oversized header. The legacy large rendering remains
 * available only for the separate onboarding treatment, never for login/reset.
 * The entrance motion is one restrained fade-up, matching the web shell.
 */

type AuthBrandProps = {
  /** One line under the wordmark: the screen's promise, in ≤6 words. */
  tagline?: string;
  /**
   * The web auth shell has two brand treatments: a compact 26px lockup inside
   * the glass card, and the larger native onboarding treatment. Login and reset
   * use the compact form; keeping the switch here prevents screens from
   * inventing a second, slightly different logo.
   */
  compact?: boolean;
  /** Diameter of the mark's circle. 70–80 is the range the hierarchy allows. */
  markSize?: number;
  wordmarkSize?: number;
  /** Set false when the screen animates its own entrance. */
  animate?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function AuthBrand({
  tagline,
  compact = true,
  markSize = AUTH.markSize,
  wordmarkSize = AUTH.wordmarkSize,
  animate = false,
  style,
}: AuthBrandProps) {
  const styles = useStyles(makeStyles);
  const onAuth = useOnAuthSurface();
  const chrome = useAuthChrome();
  const reduced = useReducedMotion();
  const enter = useRef(new Animated.Value(animate && !reduced ? 0 : 1)).current;

  useEffect(() => {
    if (!animate || reduced) {
      enter.setValue(1);
      return;
    }
    const animation = Animated.timing(enter, {
      toValue: 1,
      duration: 420,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [animate, enter, reduced]);

  const opacity = enter;
  const translateY = enter.interpolate({ inputRange: [0, 1], outputRange: [12, 0] });

  if (compact) {
    /* Small and minimal, exactly as the web's `.auth-brand` draws it: the mark
       on its own, the wordmark under it — "Whis" in ink, "per" on the brand
       ramp. The gradient tile and its `#0b0716` inner are gone: they existed to
       give the old illustrated ghost an edge to sit on, and they were painting a
       second, competing logo around the real one. */
    return (
      <Animated.View style={[styles.compactHost, { opacity, transform: [{ translateY }] }, style]}>
        {/* Redesign lockup: ghost mark 38 + wordmark in one left-aligned row,
            "per" on the bright ramp (#22d3ee→#a855f7; neutral in mono) via
            the existing MaskedView gradient-text technique. */}
        <BrandMark size={38} />
        <View style={styles.wordmarkRow} accessible accessibilityLabel="Whisper">
          <Text style={[styles.compactWordmark, onAuth && styles.compactWordmarkOnAuth]} accessibilityElementsHidden>Whis</Text>
          <MaskedView maskElement={<Text style={styles.compactWordmark}>per</Text>} importantForAccessibility="no-hide-descendants">
            <LinearGradient colors={chrome.solid ? [...chrome.accentColors] : GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0.6 }}>
              <Text style={[styles.compactWordmark, { opacity: 0 }]}>per</Text>
            </LinearGradient>
          </MaskedView>
        </View>
      </Animated.View>
    );
  }

  return (
    <Animated.View style={[styles.host, { opacity, transform: [{ translateY }] }, style]}>

      {/* The onboarding treatment, mark plain — the same rule as the compact
          one. The translucent circular plate and its gradient were the old
          ghost's frame; the new mark does not need framing at any size. */}
      <BrandMark size={markSize} />

      <Text style={[styles.wordmark, { fontSize: wordmarkSize, marginTop: markSize * 0.18 }]}>
        Whisper
      </Text>

      {tagline ? <Text style={styles.tagline}>{tagline}</Text> : null}
    </Animated.View>
  );
}

const makeStyles = () => StyleSheet.create({
  compactHost: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 10,
    marginBottom: 28,
  },
  wordmarkRow: { flexDirection: "row", alignItems: "center" },
  compactWordmark: {
    color: COLORS.text,
    fontSize: AUTH.wordmarkSize,
    lineHeight: AUTH.wordmarkSize * 1.1,
    fontWeight: "800",
    letterSpacing: -0.6,
  },
  /* `.auth-brand-word` is white on the always-dark shell. "per" is the blue
     stop of the clipped brand ramp, not the theme's purple. */
  compactWordmarkOnAuth: { color: AUTH.textOnAuth },
  host: {
    alignItems: "center",
    marginBottom: 24,
  },
  wordmark: {
    fontWeight: "700",
    letterSpacing: -1,
    textAlign: "center",
  },
  tagline: {
    color: COLORS.textSoft,
    opacity: 0.6,
    fontSize: AUTH.taglineSize,
    fontWeight: "600",
    lineHeight: 20,
    textAlign: "center",
    marginTop: 8,
    paddingHorizontal: 16,
  },
});
