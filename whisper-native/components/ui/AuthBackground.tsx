import React, { useMemo, useRef } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Circle, Defs, RadialGradient, Rect, Stop } from "react-native-svg";

import { AUTH } from "./tokens";
import { COLORS, GLASS } from "@/lib/theme";
import { useReducedMotion } from "./useReducedMotion";

/**
 * AUTH BACKGROUND — the shell every auth screen stands on.
 *
 * The web's `.auth-shell` is a near-black page (`#050208`) with four blurred
 * aurora blobs behind the card. Native has no CSS `filter: blur`, so the blobs
 * are drawn as **radial gradients** (`react-native-svg`, already a dependency
 * for the chat wallpaper): a soft falloff is exactly what a blur produces, and
 * it costs one static SVG per blob instead of a blur surface.
 *
 *   - base: `#0a0814` → `#1a0a2e`, corner to corner;
 *   - a violet radial glow at the centre, so the card is lit from behind;
 *   - four bokeh blobs in the web's own colours, **pulsing scale 1.0 → 1.15 →
 *     1.0 on a 6s loop** (and an 8s counter-phase for the second pair, so the
 *     background breathes instead of blinking);
 *   - a vignette at the bottom, which is what keeps white text legible over the
 *     glow on a small phone.
 *
 * Two `Animated.Value`s drive all four blobs — the pulse is a transform and an
 * opacity on the UI thread, so it never competes with a keyboard or a request.
 * Under reduced motion the values park mid-breath: the background stays lit,
 * it just stops moving.
 *
 * `pointerEvents="none"` and hidden from accessibility: it is decoration, and
 * decoration that swallows a tap on the "Continue with Google" button is a bug.
 */

let uid = 0;

function Bokeh({
  size,
  color,
  peakOpacity = 1,
}: {
  size: number;
  color: string;
  peakOpacity?: number;
}) {
  /* Unique per instance: `url(#id)` resolves document-wide in react-native-svg,
     so two blobs sharing an id would both paint the first one's gradient. */
  const id = useMemo(() => {
    uid += 1;
    return `whisper-bokeh-${uid}`;
  }, []);

  return (
    <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <Defs>
        <RadialGradient id={id} cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={color} stopOpacity={peakOpacity} />
          <Stop offset="0.45" stopColor={color} stopOpacity={peakOpacity * 0.55} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${id})`} />
    </Svg>
  );
}

export function AuthBackground({ vignette = true }: { vignette?: boolean }) {
  const reduced = useReducedMotion();
  const isDark = GLASS.tint === "dark";
  /* Unique per mount: two auth screens are on screen at once during a
     transition, and both would otherwise declare the same gradient id. */
  const centreId = useMemo(() => {
    uid += 1;
    return `whisper-auth-centre-${uid}`;
  }, []);

  const breathe = useRef(new Animated.Value(0)).current;
  const counter = useRef(new Animated.Value(1)).current;

  const loops = useRef<{ stop: () => void }[]>([]);

  React.useEffect(() => {
    if (reduced) {
      /* Parked mid-breath rather than at rest — the blobs stay at their lit
         size instead of collapsing to the smallest one. */
      breathe.setValue(0.5);
      counter.setValue(0.5);
      return;
    }

    const make = (value: Animated.Value, from: number, to: number, duration: number) => {
      value.setValue(from);
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(value, { toValue: to, duration: duration / 2, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
          Animated.timing(value, { toValue: from, duration: duration / 2, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        ]),
      );
      loop.start();
      return loop;
    };

    loops.current = [make(breathe, 0, 1, AUTH.bokehDuration), make(counter, 1, 0, 8000)];

    return () => {
      loops.current.forEach((loop) => loop.stop());
      loops.current = [];
    };
  }, [breathe, counter, reduced]);

  /* scale 1.0 → 1.15 → 1.0, with opacity riding along so the blob brightens as
     it swells — a flat scale reads as a zoom, this reads as light. */
  const scale = breathe.interpolate({ inputRange: [0, 1], outputRange: [1, AUTH.bokehPulse] });
  const glow = breathe.interpolate({ inputRange: [0, 1], outputRange: [0.72, 1] });
  const scaleAlt = counter.interpolate({ inputRange: [0, 1], outputRange: [1, AUTH.bokehPulse] });
  const glowAlt = counter.interpolate({ inputRange: [0, 1], outputRange: [0.68, 1] });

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

      {/* The centre glow the card floats on. */}
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <RadialGradient id={centreId} cx="50%" cy="40%" r="62%">
            <Stop offset="0" stopColor={isDark ? AUTH.violet : COLORS.violet} stopOpacity={isDark ? "0.24" : "0.12"} />
            <Stop offset="0.6" stopColor={isDark ? AUTH.violet : COLORS.violet} stopOpacity={isDark ? "0.07" : "0.04"} />
            <Stop offset="1" stopColor={AUTH.violet} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${centreId})`} />
      </Svg>

      {/* The web's four aurora blobs, one per corner of the composition. */}
      <Animated.View style={[styles.blob, styles.blobOne, { transform: [{ scale }] }]}>
        <Animated.View style={{ opacity: glow }}>
          <Bokeh size={360} color={AUTH.bokehPurple} />
        </Animated.View>
      </Animated.View>

      <Animated.View style={[styles.blob, styles.blobTwo, { transform: [{ scale: scaleAlt }] }]}>
        <Animated.View style={{ opacity: glowAlt }}>
          <Bokeh size={400} color={AUTH.bokehOrchid} />
        </Animated.View>
      </Animated.View>

      <Animated.View style={[styles.blob, styles.blobThree, { transform: [{ scale }] }]}>
        <Animated.View style={{ opacity: glowAlt }}>
          <Bokeh size={300} color={AUTH.bokehPink} />
        </Animated.View>
      </Animated.View>

      <Animated.View style={[styles.blob, styles.blobFour, { transform: [{ scale: scaleAlt }] }]}>
        <Animated.View style={{ opacity: glow }}>
          <Bokeh size={240} color={AUTH.bokehIndigo} />
        </Animated.View>
      </Animated.View>

      {/* The violet bokeh the brief calls for by name: `rgba(139,92,246,0.15)`,
          200+ radius, 6s pulse. */}
      <Animated.View
        style={[
          styles.blob,
          styles.blobCentre,
          {
            width: AUTH.bokehRadius * 2,
            height: AUTH.bokehRadius * 2,
            borderRadius: AUTH.bokehRadius,
            transform: [{ scale }],
          },
        ]}
      >
        <Animated.View style={{ opacity: glow }}>
          <Bokeh size={AUTH.bokehRadius * 2} color={AUTH.bokehViolet} />
        </Animated.View>
      </Animated.View>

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

const styles = StyleSheet.create({
  blob: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
  },
  blobOne: { top: -150, left: -140 },
  blobTwo: { bottom: -190, right: -150 },
  blobThree: { top: "38%", left: "52%" },
  blobFour: { top: "18%", right: -60 },
  blobCentre: { top: "24%", alignSelf: "center" },
});
