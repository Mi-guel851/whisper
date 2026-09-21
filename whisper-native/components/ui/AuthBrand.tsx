import { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";

import { GradientText } from "@/components/GradientText";
import { GhostMark } from "@/components/Logo";
import { AUTH } from "./tokens";
import { COLORS, GLASS, useStyles } from "@/lib/theme";
import { useReducedMotion } from "./useReducedMotion";

/**
 * AUTH BRAND — the lockup above the card on every auth screen.
 *
 * The hierarchy is the rule, and this component *is* the rule, so a screen
 * cannot drift from it:
 *
 *   1. the ghost mark, centred, in an 80×80 circle of `rgba(255,255,255,0.05)`;
 *   2. the "Whisper" wordmark in gradient text (cyan-400 → purple-500), 32/700,
 *      drawn with `MaskedView` + `LinearGradient` — the same material as every
 *      primary button, which is the point;
 *   3. one line of tagline, white at 0.6, 14px.
 *
 * The circle carries a violet halo and a cyan-tinted shadow, and a hairline
 * gradient ring inside its edge, so it reads as a lit object rather than a
 * sticker. The whole lockup fades up 12px on mount (420ms, out-cubic) — the
 * entrance the site's auth screens get from Framer Motion, on the UI thread.
 *
 * Pass the screen's own line as `tagline`; the sizes are props only because a
 * small phone and a tablet want slightly different ones, not because a screen
 * is allowed to reinvent the lockup.
 */

type AuthBrandProps = {
  /** One line under the wordmark: the screen's promise, in ≤6 words. */
  tagline?: string;
  /** Diameter of the mark's circle. 70–80 is the range the hierarchy allows. */
  markSize?: number;
  wordmarkSize?: number;
  /** Set false when the screen animates its own entrance. */
  animate?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function AuthBrand({
  tagline,
  markSize = AUTH.markSize,
  wordmarkSize = AUTH.wordmarkSize,
  animate = true,
  style,
}: AuthBrandProps) {
  const styles = useStyles(makeStyles);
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

  return (
    <Animated.View style={[styles.host, { opacity, transform: [{ translateY }] }, style]}>
      <View style={[styles.markHalo, { width: markSize + 26, height: markSize + 26, borderRadius: (markSize + 26) / 2 }]} />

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

      <GradientText
        colors={[AUTH.cyan, AUTH.purple]}
        style={[styles.wordmark, { fontSize: wordmarkSize, marginTop: markSize * 0.18 }]}
      >
        Whisper
      </GradientText>

      {tagline ? <Text style={styles.tagline}>{tagline}</Text> : null}
    </Animated.View>
  );
}

const makeStyles = () => StyleSheet.create({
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
    shadowColor: AUTH.cyan,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.28,
    shadowRadius: 18,
    elevation: 6,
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
