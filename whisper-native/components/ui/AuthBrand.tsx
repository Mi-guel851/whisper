import { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import MaskedView from "@react-native-masked-view/masked-view";
import { LinearGradient } from "expo-linear-gradient";

import { GhostMark } from "@/components/Logo";
import { AUTH } from "./tokens";
import { COLORS, GLASS, useStyles } from "@/lib/theme";
import { useOnAuthSurface } from "./AuthGlass";
import { useReducedMotion } from "./useReducedMotion";

/**
 * AUTH BRAND — the compact lockup inside the shared auth glass card.
 *
 * The web auth shell uses a 24px ghost inside a 42px gradient mark above
 * the 22px wordmark. `compact` is the default so a screen cannot accidentally bring
 * back the old native-only oversized header. The legacy large rendering remains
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
    /* Small and minimal, as the web's `.auth-brand` now draws it: the ghost
       in a 44px gradient-bordered rounded square, the wordmark under it —
       "Whis" in ink, "per" on the brand ramp. */
    return (
      <Animated.View style={[styles.compactHost, { opacity, transform: [{ translateY }] }, style]}>
        <LinearGradient
          colors={["#22d3ee", "#3b82f6", "#a855f7"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.compactMark}
        >
          <View style={styles.compactMarkInner}>
            <GhostMark size={24} />
          </View>
        </LinearGradient>
        <View style={styles.wordmarkRow} accessible accessibilityLabel="Whisper">
          <Text style={[styles.compactWordmark, onAuth && styles.compactWordmarkOnAuth]} accessibilityElementsHidden>Whis</Text>
          <MaskedView maskElement={<Text style={styles.compactWordmark}>per</Text>} importantForAccessibility="no-hide-descendants">
            <LinearGradient colors={["#22d3ee", "#3b82f6", "#a855f7"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
              <Text style={[styles.compactWordmark, { opacity: 0 }]}>per</Text>
            </LinearGradient>
          </MaskedView>
        </View>
      </Animated.View>
    );
  }

  return (
    <Animated.View style={[styles.host, { opacity, transform: [{ translateY }] }, style]}>

      <View
        style={[
          styles.mark,
          { width: markSize, height: markSize, borderRadius: markSize / 2 },
        ]}
      >
        <LinearGradient
          pointerEvents="none"
          colors={["rgba(34,211,238,0.20)", "rgba(168,85,247,0.18)"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        <GhostMark size={Math.round(markSize * 0.5)} />
      </View>

      <Text style={[styles.wordmark, { fontSize: wordmarkSize, marginTop: markSize * 0.18 }]}>
        Whisper
      </Text>

      {tagline ? <Text style={styles.tagline}>{tagline}</Text> : null}
    </Animated.View>
  );
}

const makeStyles = () => StyleSheet.create({
  compactHost: {
    alignItems: "center",
    justifyContent: "center",
    gap: 8.8,
    marginBottom: 20,
  },
  compactMark: {
    width: 42,
    height: 42,
    borderRadius: 13,
    padding: 1.5,
    overflow: "hidden",
  },
  compactMarkInner: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 11.5,
    backgroundColor: "#0b0716",
  },
  wordmarkRow: { flexDirection: "row", alignItems: "center" },
  compactWordmark: {
    color: COLORS.text,
    fontSize: AUTH.wordmarkSize,
    lineHeight: AUTH.wordmarkSize * 1.1,
    fontWeight: "800",
    letterSpacing: -0.4,
  },
  /* `.auth-brand-word` is white on the always-dark shell. "per" is the blue
     stop of the clipped brand ramp, not the theme's purple. */
  compactWordmarkOnAuth: { color: AUTH.textOnAuth },
  host: {
    alignItems: "center",
    marginBottom: 24,
  },
  /* A soft violet ring behind the circle — the halo the site's brand mark gets
     from the aurora behind it. */
  markHalo: {
    position: "absolute",
    top: -13,
    backgroundColor: "rgba(139,92,246,0.10)",
  },
  mark: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: GLASS.buttonSecondary.bg,
    borderWidth: 1,
    borderColor: GLASS.border,
    overflow: "hidden",
    /* The mark is an icon treatment, not a raised control. Keep its rim
       lighting in the background/border so Android cannot add a black cast. */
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
