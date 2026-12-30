import { useCallback, useId, useState } from "react";
import { StyleSheet, View, type LayoutChangeEvent } from "react-native";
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

import { useAuthChrome } from "@/lib/useAuthChrome";
import { useFocusedAnimation } from "@/lib/useFocusedAnimation";
import { authWireGeometry } from "./authLayout";
import { useStyles } from "@/lib/theme";
import { AUTH } from "./tokens";

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * AUTH BACKGROUND — the shell every auth screen stands on.
 *
 * Dark/mono (redesign): flat #050508 with two faint static corner glows —
 * cyan top-left, purple bottom-right; no wash, waves or blooms.
 * Light (untouched): the web shell's edge-to-edge wash with wire rims
 * carrying a short bright dash from one end to the other.
 *
 * `pointerEvents="none"` and hidden from accessibility: it is decoration, and
 * decoration that swallows a tap on the "Continue with Google" button is a bug.
 */

/** Wave geometry follows the web inside a measured, clipped safe viewport. */
/** Web glint: dash 110, gap 1680, offsets 160 → -1680. Scaled with the wire. */
const GLINT_DASH = 110;
const GLINT_GAP = 1680;
/* The shell wash, per theme. Dark is unchanged (these are the shipped stops). */
const DARK_WASH = [
  "rgba(88, 28, 176, 0.72)",
  "rgba(26, 10, 48, 0.35)",
  "rgba(5, 2, 8, 0)",
  "rgba(5, 2, 8, 0)",
  "rgba(8, 60, 82, 0.55)",
  "rgba(14, 140, 168, 0.62)",
] as const;
const LIGHT_WASH = [
  "rgba(139, 92, 246, 0.16)",
  "rgba(139, 92, 246, 0.07)",
  "rgba(255, 255, 255, 0)",
  "rgba(255, 255, 255, 0)",
  "rgba(34, 211, 238, 0.10)",
  "rgba(34, 211, 238, 0.15)",
] as const;
/* Edge shading only. On white, darkening the edges would read as dirt; the
   light room gets a faint violet fall-off instead. */
const DARK_VIGNETTE = ["rgba(5,2,8,0.08)", "rgba(5,2,8,0)", "rgba(5,2,8,0)", "rgba(5,2,8,0.06)"] as const;
const LIGHT_VIGNETTE = [
  "rgba(99,75,255,0.05)",
  "rgba(99,75,255,0)",
  "rgba(99,75,255,0)",
  "rgba(99,75,255,0.04)",
] as const;

const GLINT_FROM = 160;
const GLINT_TO = -1680;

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
  const from = GLINT_FROM * scale;
  const to = GLINT_TO * scale;
  const offset = useSharedValue(reverse ? to : from);

  useFocusedAnimation(useCallback(() => {
    const start = reverse ? to : from;
    const end = reverse ? from : to;
    offset.value = start;
    offset.value = withRepeat(withTiming(end, { duration, easing: Easing.linear }), -1, false);
  }, [duration, from, offset, reverse, to]), useCallback(() => {
    cancelAnimation(offset);
  }, [offset]));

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

/** "rgba(14,116,144,0.28)" -> svg stop colour + opacity. */
function parseRgba(value: string): { color: string; opacity: number } {
  const match = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/);
  if (!match) return { color: value, opacity: 1 };
  const hex = [match[1], match[2], match[3]].map(part => Number(part).toString(16).padStart(2, "0")).join("");
  return { color: `#${hex}`, opacity: match[4] ? Number(match[4]) : 1 };
}

export function AuthBackground({ vignette = true }: { vignette?: boolean }) {
  const chrome = useAuthChrome();
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const rimGradientId = `auth-rim-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const geometry = authWireGeometry(viewport.width, viewport.height);
  const { width: rimWidth, height: groundHeight, scale } = geometry;
  const onLayout = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    setViewport(current => Math.abs(current.width - layout.width) > 0.5 || Math.abs(current.height - layout.height) > 0.5
      ? { width: layout.width, height: layout.height } : current);
  }, []);

  if (chrome.solid) {
    /* REDESIGN GROUND (dark/mono): flat #050508, only two faint STATIC corner
       glows — cyan top-left, purple bottom-right (neutral white in mono).
       No wash, no waves, no blooms, nothing animated. */
    const top = parseRgba(chrome.cornerGlowTop);
    const bottom = parseRgba(chrome.cornerGlowBottom);
    return (
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.root, { backgroundColor: chrome.backgroundTop }]}
        testID="auth-background"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} pointerEvents="none">
          <Defs>
            <RadialGradient id="auth-corner-top" cx="12%" cy="0%" rx="70%" ry="46%">
              <Stop offset="0" stopColor={top.color} stopOpacity={top.opacity} />
              <Stop offset="0.68" stopColor={top.color} stopOpacity={0} />
            </RadialGradient>
            <RadialGradient id="auth-corner-bottom" cx="96%" cy="100%" rx="66%" ry="44%">
              <Stop offset="0" stopColor={bottom.color} stopOpacity={bottom.opacity} />
              <Stop offset="0.7" stopColor={bottom.color} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#auth-corner-top)" />
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#auth-corner-bottom)" />
        </Svg>
      </View>
    );
  }

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.root]}
      testID="auth-background"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {/* `.auth-shell` wash, same stops, over #050208. Opaque hex bands were
          what made the native ground look striped instead of blended. */}
      {/* THE WASH FOLLOWS THE THEME.
          On the dark room these stops subtract light towards the middle, which
          is what makes the form read. On a light room the same geometry is
          meaningless — a purple film over white is mud — so the light column
          paints a bright violet-to-cyan tint instead and lets the near-white
          shell stay near-white. Same six stops, same locations, inverted role;
          that is why switching themes no longer leaves this screen dark. */}
      <LinearGradient
        colors={chrome.isLight ? LIGHT_WASH : DARK_WASH}
        locations={[0, 0.22, 0.42, 0.58, 0.82, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <RadialGradient id="auth-rad-top" cx="50%" cy="-4%" rx="39%" ry="42%">
            <Stop offset="0" stopColor="#a855f7" stopOpacity={chrome.isLight ? 0.22 : 0.5} />
            <Stop offset="0.68" stopColor="#a855f7" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="auth-rad-bottom" cx="50%" cy="92%" rx="44%" ry="36%">
            <Stop offset="0" stopColor="#22d3ee" stopOpacity={chrome.isLight ? 0.18 : 0.38} />
            <Stop offset="0.7" stopColor="#22d3ee" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#auth-rad-top)" />
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#auth-rad-bottom)" />
      </Svg>

      {vignette ? (
        <LinearGradient
          colors={chrome.isLight ? LIGHT_VIGNETTE : DARK_VIGNETTE}
          locations={[0, 0.18, 0.78, 1]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}

      {/* One SVG, one gradient — the same stops that already paint the top
          wire. A second Svg with its own `url(#…)` stroke did not paint on
          Android, so the mirrored bottom rim never appeared. Both paths are
          in layout points inside this measured, clipped safe viewport. */}
      <View
        testID="auth-rim-viewport"
        pointerEvents="none"
        onLayout={onLayout}
        style={[StyleSheet.absoluteFill, { top: insets.top, bottom: insets.bottom, overflow: "hidden" }]}
      >
      <Svg
        width={rimWidth}
        height={groundHeight}
        viewBox={`0 0 ${rimWidth} ${groundHeight}`}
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
        <TravelingWire d={geometry.top} gradientId={rimGradientId} duration={6400} scale={scale} />
        <TravelingWire d={geometry.bottom} gradientId={rimGradientId} duration={8200} reverse scale={scale} />
      </Svg>
      </View>
    </View>
  );
}

/** The reset screen's crossed ribbon. Brand stops only; both glints travel the wires. */
export function AuthWaveAccent() {
  const offset = useSharedValue(160);
  const offsetLate = useSharedValue(-760);

  const gradientId = `auth-accent-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  useFocusedAnimation(useCallback(() => {
    offset.value = 160;
    offset.value = withRepeat(withTiming(-1680, { duration: 3600, easing: Easing.linear }), -1, false);
    offsetLate.value = -760;
    offsetLate.value = withRepeat(withTiming(-2600, { duration: 3600, easing: Easing.linear }), -1, false);
  }, [offset, offsetLate]), useCallback(() => {
    cancelAnimation(offset);
    cancelAnimation(offsetLate);
  }, [offset, offsetLate]));

  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: offset.value,
  }));
  const animatedLate = useAnimatedProps(() => ({
    strokeDashoffset: offsetLate.value,
  }));

  return (
    <Svg width={184} height={42} viewBox="0 0 280 52" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Defs>
        <SvgGradient id={gradientId} x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor="#a855f7" />
          <Stop offset="0.55" stopColor="#6366f1" />
          <Stop offset="1" stopColor="#22d3ee" />
        </SvgGradient>
      </Defs>
      <Path
        d="M6 32 C 42 6, 86 46, 140 24 S 228 4, 274 22"
        fill="none"
        stroke={`url(#${gradientId})`}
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
        stroke={`url(#${gradientId})`}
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

/* A FACTORY, not a module constant: `AUTH.backgroundTop` is rebound on every
   palette change, and a sheet built at import froze the first theme. These
   components already re-render with the palette, so rebuilding here makes the
   frame match the room on the same frame. */
const makeStyles = () => StyleSheet.create({
  root: {
    zIndex: 0,
    /* Overwritten inline by the themed shell; kept themed so a missing inline
       colour can never flash black behind a light room. */
    backgroundColor: AUTH.backgroundTop,
    overflow: "hidden",
  },
  /* The SVG fills only the measured safe content area. Both wires stay inside the safe viewport. */
  rim: {
    position: "absolute",
    top: 0,
    left: 0,
    zIndex: 2,
  },
});
