import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient as SvgGradient, Path, Stop } from "react-native-svg";

import { useReducedMotion } from "./useReducedMotion";

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * AUTH BACKGROUND — the shell every auth screen stands on.
 *
 * Not a flat black field. The ground is an edge-to-edge wash: purple light
 * along the top, cyan along the bottom, dark enough in the middle that the
 * form still reads. The wire rims carry a short bright dash that travels from
 * one end to the other — the same stroke the web paints, not a second palette.
 *
 * `pointerEvents="none"` and hidden from accessibility: it is decoration, and
 * decoration that swallows a tap on the "Continue with Google" button is a bug.
 */
const WIRE = "M0 70 C 60 15, 120 95, 180 55 S 300 5, 360 40";
const TRAVEL = 1720;

function TravelingWire({
  gradientId,
  duration,
  reverse = false,
}: {
  gradientId: string;
  duration: number;
  reverse?: boolean;
}) {
  const reduced = useReducedMotion();
  const offset = useSharedValue(reverse ? -TRAVEL : 0);

  useEffect(() => {
    if (reduced) {
      cancelAnimation(offset);
      offset.value = 180;
      return;
    }
    offset.value = reverse ? -TRAVEL : 0;
    offset.value = withRepeat(
      withTiming(reverse ? 0 : -TRAVEL, { duration, easing: Easing.linear }),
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
      <Path d={WIRE} fill="none" stroke={`url(#${gradientId})`} strokeWidth={8} strokeLinecap="round" opacity={0.28} />
      <Path d={WIRE} fill="none" stroke={`url(#${gradientId})`} strokeWidth={1.6} strokeLinecap="round" opacity={0.75} />
      <AnimatedPath
        d={WIRE}
        fill="none"
        stroke="#f4fbff"
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeDasharray="70 1600"
        animatedProps={animatedProps}
        opacity={0.92}
      />
    </>
  );
}

export function AuthBackground({ vignette = true }: { vignette?: boolean }) {
  const reduced = useReducedMotion();
  const drift = useSharedValue(0);

  useEffect(() => {
    if (reduced) {
      cancelAnimation(drift);
      drift.value = 0;
      return;
    }
    drift.value = withRepeat(withTiming(1, { duration: 16000, easing: Easing.inOut(Easing.sin) }), -1, true);
    return () => cancelAnimation(drift);
  }, [drift, reduced]);

  const topBloom = useAnimatedStyle(() => ({
    transform: [{ translateX: -12 + drift.value * 28 }, { translateY: drift.value * 10 }],
  }));
  const bottomBloom = useAnimatedStyle(() => ({
    transform: [{ translateX: 16 - drift.value * 32 }, { translateY: -drift.value * 8 }],
  }));

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { zIndex: 0 }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <LinearGradient
        colors={["#3a1468", "#14081f", "#050208", "#071820", "#0c4a58"]}
        locations={[0, 0.22, 0.48, 0.78, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      <Animated.View style={[styles.bloomTop, topBloom]}>
        <LinearGradient
          colors={["rgba(167,139,250,0.55)", "rgba(109,40,217,0.16)", "rgba(109,40,217,0)"]}
          locations={[0, 0.46, 1]}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
      <Animated.View style={[styles.bloomBottom, bottomBloom]}>
        <LinearGradient
          colors={["rgba(34,211,238,0)", "rgba(59,130,246,0.16)", "rgba(34,211,238,0.42)"]}
          locations={[0, 0.45, 1]}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      <View style={styles.waves}>
        <Svg height={110} width="100%" viewBox="0 0 360 110" preserveAspectRatio="none" style={styles.waveTop}>
          <Defs>
            <SvgGradient id="auth-wave-top" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor="#22d3ee" />
              <Stop offset="0.5" stopColor="#3b82f6" />
              <Stop offset="1" stopColor="#a855f7" />
            </SvgGradient>
          </Defs>
          <TravelingWire gradientId="auth-wave-top" duration={6400} />
        </Svg>
        <Svg height={110} width="100%" viewBox="0 0 360 110" preserveAspectRatio="none" style={styles.waveBottom}>
          <Defs>
            <SvgGradient id="auth-wave-bottom" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor="#22d3ee" />
              <Stop offset="0.5" stopColor="#3b82f6" />
              <Stop offset="1" stopColor="#a855f7" />
            </SvgGradient>
          </Defs>
          <TravelingWire gradientId="auth-wave-bottom" duration={8200} reverse />
        </Svg>
      </View>

      {vignette ? (
        <LinearGradient
          colors={["rgba(5,2,8,0.16)", "rgba(5,2,8,0)", "rgba(5,2,8,0)", "rgba(5,2,8,0.1)"]}
          locations={[0, 0.2, 0.78, 1]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
    </View>
  );
}

/** The reset screen's crossed ribbon. Brand stops only; the glint travels the wire. */
export function AuthWaveAccent() {
  const reduced = useReducedMotion();
  const offset = useSharedValue(0);

  useEffect(() => {
    if (reduced) {
      cancelAnimation(offset);
      offset.value = 40;
      return;
    }
    offset.value = withRepeat(withTiming(-294, { duration: 3600, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(offset);
  }, [offset, reduced]);

  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: offset.value,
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
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeDasharray="28 260"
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
    </Svg>
  );
}

const styles = StyleSheet.create({
  bloomTop: {
    position: "absolute",
    top: -80,
    left: "6%",
    right: "6%",
    height: "46%",
    borderRadius: 220,
    overflow: "hidden",
  },
  bloomBottom: {
    position: "absolute",
    bottom: -70,
    left: "-8%",
    right: "-8%",
    height: "38%",
    borderRadius: 220,
    overflow: "hidden",
  },
  waves: {
    ...StyleSheet.absoluteFillObject,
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
