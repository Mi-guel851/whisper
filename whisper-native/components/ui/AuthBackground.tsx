import { StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Defs, LinearGradient as SvgGradient, Path, Stop } from "react-native-svg";

import { AUTH } from "./tokens";
import { COLORS, GLASS } from "@/lib/theme";

/**
 * AUTH BACKGROUND — the shell every auth screen stands on.
 *
 * The loud pulsing aurora is gone, and so is the drifting word wall: on the auth
 * screens it made the form read as a poster behind moving type, and the same
 * change shipped on the web shell the day the fields became the only surfaces on
 * screen. The wall is still the *public profile* page's backdrop
 * (`components/home/HomeHero.tsx` keeps the home variant).
 *
 * What stays is the atmosphere: a calm near-black corner gradient and the bottom
 * vignette that keeps the copy legible on a small phone.
 *
 * On top of that sit the reference screens' wave ribbons: one thin gradient
 * stroke along the top edge and one along the bottom, in the brand ramp's own
 * stops. Strokes only — no bloom, no blur — so the retired-glow rule holds.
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

      <View style={styles.waves}>
        <Svg height={110} width="100%" viewBox="0 0 360 110" preserveAspectRatio="none" style={styles.waveTop}>
          <Defs>
            <SvgGradient id="auth-wave" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor="#22d3ee" />
              <Stop offset="0.5" stopColor="#3b82f6" />
              <Stop offset="1" stopColor="#a855f7" />
            </SvgGradient>
          </Defs>
          <Path
            d="M0 70 C 60 15, 120 95, 180 55 S 300 5, 360 40"
            fill="none"
            stroke="url(#auth-wave)"
            strokeWidth={1.5}
            strokeLinecap="round"
            opacity={0.55}
          />
        </Svg>
        <Svg height={110} width="100%" viewBox="0 0 360 110" preserveAspectRatio="none" style={styles.waveBottom}>
          <Path
            d="M0 70 C 60 15, 120 95, 180 55 S 300 5, 360 40"
            fill="none"
            stroke="url(#auth-wave)"
            strokeWidth={1.5}
            strokeLinecap="round"
            opacity={0.55}
          />
        </Svg>
      </View>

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

/** The reset screen's crossed ribbon. Brand stops only, no bloom. */
export function AuthWaveAccent() {
  return (
    <Svg width={184} height={42} viewBox="0 0 280 52" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Defs>
        <SvgGradient id="auth-accent-wave" x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor="#a855f7" />
          <Stop offset="0.55" stopColor="#3b82f6" />
          <Stop offset="1" stopColor="#22d3ee" />
        </SvgGradient>
      </Defs>
      <Path
        d="M6 32 C 42 6, 86 46, 140 24 S 228 4, 274 22"
        fill="none"
        stroke="url(#auth-accent-wave)"
        strokeWidth={2.5}
        strokeLinecap="round"
      />
      <Path
        d="M6 18 C 52 42, 98 4, 148 26 S 222 44, 274 16"
        fill="none"
        stroke="url(#auth-accent-wave)"
        strokeWidth={2.5}
        strokeLinecap="round"
        opacity={0.55}
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  waves: {
    ...StyleSheet.absoluteFill,
  },
  waveTop: {
    position: "absolute",
    top: -24,
    left: 0,
    right: 0,
  },
  waveBottom: {
    position: "absolute",
    bottom: -24,
    left: 0,
    right: 0,
    transform: [{ scaleY: -1 }],
  },
});
