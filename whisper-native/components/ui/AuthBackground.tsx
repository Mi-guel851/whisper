import { useEffect } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedProps,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient as SvgGradient, Path, RadialGradient, Rect, Stop } from "react-native-svg";

import { useReducedMotion } from "./useReducedMotion";

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * AUTH BACKGROUND — the shell every auth screen stands on.
 *
 * Not a flat black field, and not two clipped circles. The ground is the web
 * shell's edge-to-edge wash: purple light along the top, cyan along the
 * bottom, dark enough in the middle that the form still reads. The wire rims
 * sit on those edges and carry a short bright dash from one end to the other.
 *
 * `pointerEvents="none"` and hidden from accessibility: it is decoration, and
 * decoration that swallows a tap on the "Continue with Google" button is a bug.
 */
/**
 * The web shell's wire, in its own coordinate space (`viewBox="0 0 1440 180"`).
 * Drawing it in a 360-wide box stretched the 1.6px hairline into a ribbon and
 * made the dash gap longer than the path, so the light left the wire.
 */
const WIRE = "M0 120 C 240 20, 480 170, 720 90 S 1200 10, 1440 70";
/** Same curve, mirrored in Y, so the bottom rim does not depend on a view flip. */
const WIRE_MIRROR = "M0 60 C 240 160, 480 10, 720 90 S 1200 170, 1440 110";
const RIM_H = 176;
const RIM_HANG = -40;
const GLINT_FROM = 160;
const GLINT_TO = -1680;

function TravelingWire({
  gradientId,
  duration,
  reverse = false,
  d,
}: {
  gradientId: string;
  duration: number;
  reverse?: boolean;
  d: string;
}) {
  const reduced = useReducedMotion();
  const offset = useSharedValue(reverse ? GLINT_TO : GLINT_FROM);

  useEffect(() => {
    if (reduced) {
      cancelAnimation(offset);
      offset.value = 200;
      return;
    }
    const from = reverse ? GLINT_TO : GLINT_FROM;
    const to = reverse ? GLINT_FROM : GLINT_TO;
    offset.value = from;
    offset.value = withRepeat(
      withTiming(to, { duration, easing: Easing.linear }),
      -1,
      false,
    );
    return () => cancelAnimation(offset);
  }, [duration, offset, reduced, reverse]);

  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: offset.value,
  }));

  return (
    <>
      <Path d={d} fill="none" stroke={`url(#${gradientId})`} strokeWidth={10} strokeLinecap="round" opacity={0.28} />
      <Path d={d} fill="none" stroke={`url(#${gradientId})`} strokeWidth={1.6} strokeLinecap="round" opacity={0.72} />
      <AnimatedPath
        d={d}
        fill="none"
        stroke="#f4fbff"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeDasharray="110 1680"
        animatedProps={animatedProps}
      />
    </>
  );
}

export function AuthBackground({ vignette = true }: { vignette?: boolean }) {
  const { width, height } = useWindowDimensions();
  const rimWidth = Math.max(width, 1);
  const groundHeight = Math.max(height, 1);

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { zIndex: 0, backgroundColor: "#050208" }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {/* `.auth-shell` wash, same stops, over #050208. Opaque hex bands were
          what made the native ground look striped instead of blended. */}
      <LinearGradient
        colors={[
          "rgba(88, 28, 176, 0.72)",
          "rgba(26, 10, 48, 0.35)",
          "rgba(5, 2, 8, 0)",
          "rgba(5, 2, 8, 0)",
          "rgba(8, 60, 82, 0.55)",
          "rgba(14, 140, 168, 0.62)",
        ]}
        locations={[0, 0.22, 0.42, 0.58, 0.82, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Svg width={rimWidth} height={groundHeight} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <RadialGradient id="auth-rad-top" cx="50%" cy="-4%" rx="39%" ry="42%">
            <Stop offset="0" stopColor="#a855f7" stopOpacity={0.5} />
            <Stop offset="0.68" stopColor="#a855f7" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="auth-rad-bottom" cx="50%" cy="108%" rx="44%" ry="36%">
            <Stop offset="0" stopColor="#22d3ee" stopOpacity={0.38} />
            <Stop offset="0.7" stopColor="#22d3ee" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width={rimWidth} height={groundHeight} fill="url(#auth-rad-top)" />
        <Rect x="0" y="0" width={rimWidth} height={groundHeight} fill="url(#auth-rad-bottom)" />
      </Svg>

      {vignette ? (
        <LinearGradient
          colors={["rgba(5,2,8,0.08)", "rgba(5,2,8,0)", "rgba(5,2,8,0)", "rgba(5,2,8,0.06)"]}
          locations={[0, 0.18, 0.78, 1]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}

      <View style={styles.waves} accessibilityElementsHidden>
        <Svg width={rimWidth} height={RIM_H} viewBox="0 0 1440 180" preserveAspectRatio="none" style={styles.waveTop}>
          <Defs>
            <SvgGradient id="auth-wave-top" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor="#22d3ee" />
              <Stop offset="0.5" stopColor="#3b82f6" />
              <Stop offset="1" stopColor="#a855f7" />
            </SvgGradient>
          </Defs>
          <TravelingWire gradientId="auth-wave-top" duration={6400} d={WIRE} />
        </Svg>
        <Svg width={rimWidth} height={RIM_H} viewBox="0 0 1440 180" preserveAspectRatio="none" style={styles.waveBottom}>
          <Defs>
            <SvgGradient id="auth-wave-bottom" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor="#22d3ee" />
              <Stop offset="0.5" stopColor="#3b82f6" />
              <Stop offset="1" stopColor="#a855f7" />
            </SvgGradient>
          </Defs>
          <TravelingWire gradientId="auth-wave-bottom" duration={8200} reverse d={WIRE_MIRROR} />
        </Svg>
      </View>
    </View>
  );
}

/** The reset screen's crossed ribbon. Brand stops only; both glints travel the wires. */
export function AuthWaveAccent() {
  const reduced = useReducedMotion();
  const offset = useSharedValue(160);
  const offsetLate = useSharedValue(-760);

  useEffect(() => {
    if (reduced) {
      cancelAnimation(offset);
      cancelAnimation(offsetLate);
      offset.value = 40;
      offsetLate.value = 80;
      return;
    }
    /* Same keyframes as `.auth-wave-accent .auth-wave-glint`: 3.6s, dash 34/260.
       The second wire starts half a cycle in, the web's -1.8s delay. */
    offset.value = 160;
    offset.value = withRepeat(withTiming(-1680, { duration: 3600, easing: Easing.linear }), -1, false);
    offsetLate.value = -760;
    offsetLate.value = withRepeat(withTiming(-2600, { duration: 3600, easing: Easing.linear }), -1, false);
    return () => {
      cancelAnimation(offset);
      cancelAnimation(offsetLate);
    };
  }, [offset, offsetLate, reduced]);

  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: offset.value,
  }));
  const animatedLate = useAnimatedProps(() => ({
    strokeDashoffset: offsetLate.value,
  }));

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
      <AnimatedPath
        d="M6 32 C 42 6, 86 46, 140 24 S 228 4, 274 22"
        fill="none"
        stroke="#f4fbff"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeDasharray="34 260"
        animatedProps={animatedProps}
      />
      <Path
        d="M6 18 C 52 42, 98 4, 148 26 S 222 44, 274 16"
        fill="none"
        stroke="url(#auth-accent-wave)"
        strokeWidth={2.5}
        strokeLinecap="round"
        opacity={0.55}
      />
      <AnimatedPath
        d="M6 18 C 52 42, 98 4, 148 26 S 222 44, 274 16"
        fill="none"
        stroke="#f4fbff"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeDasharray="34 260"
        animatedProps={animatedLate}
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  waves: {
    ...StyleSheet.absoluteFillObject,
    overflow: "visible",
  },
  /* `.auth-wave-top { top: -2.5rem; height: 11rem }` */
  waveTop: {
    position: "absolute",
    top: RIM_HANG,
    left: 0,
  },
  /* Same hang as the web, without a view flip — the path is already mirrored. */
  waveBottom: {
    position: "absolute",
    bottom: RIM_HANG,
    left: 0,
  },
});
