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
import Svg, { Defs, LinearGradient as SvgGradient, Path, Stop } from "react-native-svg";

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
/** The web's `M0 120 C 240 20 … 1440 70`, scaled into a 360-wide rim. */
const WIRE = "M0 86 C 60 22, 120 108, 180 64 S 300 10, 360 52";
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
      <Path d={WIRE} fill="none" stroke={`url(#${gradientId})`} strokeWidth={10} strokeLinecap="round" opacity={0.34} />
      <Path d={WIRE} fill="none" stroke={`url(#${gradientId})`} strokeWidth={2.2} strokeLinecap="round" opacity={0.92} />
      <AnimatedPath
        d={WIRE}
        fill="none"
        stroke="#f4fbff"
        strokeWidth={2.6}
        strokeLinecap="round"
        strokeDasharray="90 1600"
        animatedProps={animatedProps}
        opacity={0.92}
      />
    </>
  );
}

export function AuthBackground({ vignette = true }: { vignette?: boolean }) {
  const { width } = useWindowDimensions();
  const rimWidth = Math.max(width, 1);

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { zIndex: 0, backgroundColor: "#050208" }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {/* The web `.auth-shell` wash, full-bleed. A rounded overflow on this
          light is what painted the two circles — the gradient has to run edge
          to edge or it reads as a shape, not atmosphere. */}
      <LinearGradient
        colors={["#3a1468", "#5b21b6", "#14081f", "#050208", "#071820", "#0c4a58"]}
        locations={[0, 0.16, 0.34, 0.52, 0.78, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        colors={["rgba(168,85,247,0.42)", "rgba(88,28,176,0.16)", "rgba(88,28,176,0)"]}
        locations={[0, 0.46, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={styles.washTop}
      />
      <LinearGradient
        colors={["rgba(14,140,168,0)", "rgba(8,60,82,0.35)", "rgba(34,211,238,0.48)"]}
        locations={[0, 0.5, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={styles.washBottom}
      />

      {vignette ? (
        <LinearGradient
          colors={["rgba(5,2,8,0.08)", "rgba(5,2,8,0)", "rgba(5,2,8,0)", "rgba(5,2,8,0.06)"]}
          locations={[0, 0.2, 0.78, 1]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}

      {/* Above the wash, so the travelling rim is the edge of the screen and
          not a line buried under the vignette. */}
      <View style={styles.waves} accessibilityElementsHidden>
        <Svg width={rimWidth} height={148} viewBox="0 0 360 120" preserveAspectRatio="none" style={styles.waveTop}>
          <Defs>
            <SvgGradient id="auth-wave-top" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor="#22d3ee" />
              <Stop offset="0.5" stopColor="#3b82f6" />
              <Stop offset="1" stopColor="#a855f7" />
            </SvgGradient>
          </Defs>
          <TravelingWire gradientId="auth-wave-top" duration={6400} />
        </Svg>
        <Svg width={rimWidth} height={148} viewBox="0 0 360 120" preserveAspectRatio="none" style={styles.waveBottom}>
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
  washTop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: "42%",
  },
  washBottom: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: "36%",
  },
  waves: {
    ...StyleSheet.absoluteFillObject,
  },
  waveTop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
  },
  waveBottom: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    transform: [{ scaleY: -1 }],
  },
});
