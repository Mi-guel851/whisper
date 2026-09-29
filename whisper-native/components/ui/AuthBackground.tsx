import { StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";

import { AUTH } from "./tokens";
import { WordWall } from "@/components/WordWall";
import { COLORS, GLASS } from "@/lib/theme";

/**
 * AUTH BACKGROUND — the shell every auth screen stands on.
 *
 * The loud pulsing aurora is gone, but the web's atmospheric treatment stays:
 * a calm near-black corner gradient, the drifting Whisper word wall, and the
 * bottom vignette that keeps the copy legible on a small phone.
 *
 * `pointerEvents="none"` and hidden from accessibility: it is decoration, and
 * decoration that swallows a tap on the "Continue with Google" button is a
 * bug.
 */
export function AuthBackground({ vignette = true }: { vignette?: boolean }) {
  const isDark = GLASS.tint === "dark";

  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <LinearGradient
        colors={isDark ? [AUTH.backgroundTop, AUTH.backgroundBottom] : [COLORS.backgroundDeep, COLORS.background]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      <WordWall variant="auth" />

      {vignette ? (
        <LinearGradient
          colors={isDark ? ["rgba(5,2,8,0)", "rgba(5,2,8,0.35)", AUTH.vignette] : ["rgba(242,244,251,0)", "rgba(22,23,44,0.04)", "rgba(22,23,44,0.10)"]}
          locations={[0, 0.55, 1]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
    </View>
  );
}
