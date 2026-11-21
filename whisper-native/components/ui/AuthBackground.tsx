import { useEffect, useId } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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
 * The web shell's wire (`M0 120 C 240 20, 480 170, 720 90 S 1200 10, 1440 70`,
 * viewBox `0 0 1440 180`) is mapped into screen pixels before it is stroked.
 * A non-uniform stretch of that box turned the 1.6px hairline — and the
 * unblurred halo — into the cyan ribbon. Stroke widths below are device pixels.
 */
const VIEW_W = 1440;
const VIEW_H = 180;
const RIM_H = 176;
/** The web hangs the top wire 2.5rem past the viewport. That is right for the
 *  top: the curve should cross the status-bar edge. */
const RIM_TOP_HANG = -40;
/** Padding so the top bloom is not shaved where it crosses the status bar. */
const RIM_PAD = 16;
/**
 * How far the bottom wire's lowest peak sits above the screen edge. The web
 * seats that peak with `bottom: max(1rem, env(safe-area-inset-bottom))`. A
 * second SVG hung on `bottom` did not paint on Android — only the top wire
 * survived — so both wires are drawn in one screen-sized SVG, and this floor
 * is applied to the path itself.
 */
const RIM_CLEAR = 36;
/** The SVG starts this far above the screen so the top peak can cross the
 *  status bar without a negative path coordinate, which Android clips. */
const RIM_BLEED = 48;
/** Web glint: dash 110, gap 1680, offsets 160 → -1680. Scaled with the wire. */
const GLINT_DASH = 110;
const GLINT_GAP = 1680;
const GLINT_FROM = 160;
const GLINT_TO = -1680;

function screenWire(
  width: number,
  yAt: (control: number) => number,
): string {
  const x = (n: number) => ((n * width) / VIEW_W).toFixed(1);
  const y = (n: number) => yAt(n).toFixed(1);
  /* Same control points as the web wire: M0 120 C 240 20, 480 170, 720 90 S 1200 10, 1440 70.
     `mirror` is `.auth-wave-bottom`'s scaleY(-1), applied in `yAt` so a view
     transform cannot hide the bottom rim. */
  return `M0 ${y(120)} C ${x(240)} ${y(20)}, ${x(480)} ${y(170)}, ${x(720)} ${y(90)} S ${x(1200)} ${y(10)}, ${x(VIEW_W)} ${y(70)}`;
}

function TravelingWire({
  d,
  gradientId,
  duration,
  reverse = false,
  scale,
}: {
  d: string;
  gradientId: string;
  duration: number;
  reverse?: boolean;
  scale: number;
}) {
  const reduced = useReducedMotion();
  const from = GLINT_FROM * scale;
  const to = GLINT_TO * scale;
  const offset = useSharedValue(reverse ? to : from);

  useEffect(() => {
    if (reduced) {
      cancelAnimation(offset);
      offset.value = from;
      return;
    }
    const start = reverse ? to : from;
    const end = reverse ? from : to;
    offset.value = start;
    offset.value = withRepeat(
      withTiming(end, { duration, easing: Easing.linear }),
      -1,
      false,
    );
    return () => cancelAnimation(offset);
  }, [duration, from, offset, reduced, reverse, to]);

  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: offset.value,
  }));

  const dash = `${(GLINT_DASH * scale).toFixed(1)} ${(GLINT_GAP * scale).toFixed(1)}`;

  return (
    <>
      {/* The web blurs a 10px halo. An unblurred copy of that width is a
          ribbon, so the glow is a narrower soft stroke under the hairline. */}
      <Path d={d} fill="none" stroke={`url(#${gradientId})`} strokeWidth={7} strokeLinecap="round" opacity={0.22} />
      <Path d={d} fill="none" stroke={`url(#${gradientId})`} strokeWidth={1.6} strokeLinecap="round" opacity={0.92} />
      <AnimatedPath
        d={d}
        fill="none"
        stroke="#f4fbff"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeDasharray={dash}
        animatedProps={animatedProps}
      />
    </>
  );
}

export function AuthBackground({ vignette = true }: { vignette?: boolean }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const rimWidth = Math.max(width, 1);
  const groundHeight = Math.max(height, 1);
  const rimGradientId = `auth-rim-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const scale = rimWidth / VIEW_W;
  /* Lowest peak of the flipped wire. Never a negative hang: that is what put
     the bright rim under the home indicator. */
  const bottomFloor = Math.max(RIM_CLEAR, insets.bottom + 18);
  const sy = RIM_H / VIEW_H;
  const topWire = screenWire(rimWidth, (n) => RIM_BLEED + RIM_TOP_HANG + RIM_PAD + n * sy);
  /* `.auth-wave-bottom` + scaleY(-1): control `n` paints
     `(n - 10)` steps up from the seated floor. n = 10 is the lowest peak.
     `RIM_BLEED` is only the SVG's off-screen head — the floor is still
     measured from the screen edge. */
  const bottomWire = screenWire(
    rimWidth,
    (n) => RIM_BLEED + groundHeight - bottomFloor - ((n - 10) / VIEW_H) * RIM_H,
  );

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.root]}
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
          <RadialGradient id="auth-rad-bottom" cx="50%" cy="92%" rx="44%" ry="36%">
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

      {/* One SVG, one gradient — the same stops that already paint the top
          wire. A second Svg with its own `url(#…)` stroke did not paint on
          Android, so the mirrored bottom rim never appeared. Both paths are
          in screen pixels inside this view, which fills the window. */}
      <Svg
        width={rimWidth}
        height={groundHeight + RIM_BLEED}
        viewBox={`0 0 ${rimWidth} ${groundHeight + RIM_BLEED}`}
        style={styles.rim}
        pointerEvents="none"
      >
        <Defs>
          <SvgGradient id={rimGradientId} x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor="#22d3ee" />
            <Stop offset="0.5" stopColor="#3b82f6" />
            <Stop offset="1" stopColor="#a855f7" />
          </SvgGradient>
        </Defs>
        <TravelingWire d={topWire} gradientId={rimGradientId} duration={6400} scale={scale} />
        <TravelingWire d={bottomWire} gradientId={rimGradientId} duration={8200} reverse scale={scale} />
      </Svg>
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
  root: {
    zIndex: 0,
    backgroundColor: "#050208",
    overflow: "visible",
  },
  /* Head sits above the screen; the rest fills the window. The bottom wire's
     lowest peak is `bottomFloor` above the screen edge. */
  rim: {
    position: "absolute",
    top: -RIM_BLEED,
    left: 0,
    zIndex: 2,
  },
});
