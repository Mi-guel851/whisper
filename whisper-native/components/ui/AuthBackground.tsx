import { StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";

import { AUTH } from "./tokens";
import { COLORS, GLASS } from "@/lib/theme";

/**
 * AUTH BACKGROUND — the shell every auth screen stands on, minus the light
 * show. All glowing is off app-wide, so the pulsing bokeh aurora and the
 * violet centre glow are gone for good; what remains is the calm near-black
 * shell itself: the `#0a0814` → `#1a0a2e` corner gradient and the bottom
 * vignette that keeps white text legible on a small phone.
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
