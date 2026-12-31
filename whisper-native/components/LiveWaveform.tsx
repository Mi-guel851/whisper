import React, { memo, useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { useSkiaCanvases } from "@/components/skia/loadSkiaCanvases";
import { COLORS, PALETTE_ID, useStyles } from "@/lib/theme";

/**
 * A live, UI-thread waveform for microphone capture.
 *
 * Expo's meter updates about ten times per second. Those samples only change a
 * shared value; a repeating UI-thread phase animates the bars between samples,
 * so the visual stays fluid without copying an array or repainting the chat on
 * every meter callback.
 *
 * Phase C: one Skia canvas paints all bars from UI-thread derived values
 * once the lazy Skia module loads, replacing 26 animated views; the views
 * remain the fallback (identical envelope, lib/skiaFinesse.ts). Reduced
 * motion stops the phase loop entirely — bars then track the meter only,
 * with no travelling wave. Mono stays black-and-white: the active ink is
 * the theme cyan token (near-white in mono) and the idle ink drops its
 * violet-grey cast.
 */
export const LiveWaveform = memo(function LiveWaveform({
  metering,
  active,
  bars = 26,
  height = 22,
}: {
  metering: SharedValue<number>;
  active: boolean;
  bars?: number;
  height?: number;
}) {
  const styles = useStyles(makeStyles);
  const phase = useSharedValue(0);
  const reduced = useReducedMotion();
  const canvases = useSkiaCanvases();

  useEffect(() => {
    if (active && !reduced) {
      phase.value = withRepeat(
        withTiming(1, { duration: 920, easing: Easing.linear }),
        -1,
        false
      );
      return;
    }
    cancelAnimation(phase);
    phase.value = withTiming(0, { duration: 160, easing: Easing.out(Easing.quad) });
  
return () => { cancelAnimation(phase); };
}, [active, phase, reduced]);

  const inactiveColor = PALETTE_ID === "mono" ? "rgba(231,233,234,0.45)" : "rgba(150,150,170,0.55)";
  if (canvases) {
    const { LiveWaveformCanvas } = canvases;
    return (
      <View style={{ height }} accessibilityLabel="Live voice waveform">
        <LiveWaveformCanvas
          metering={metering}
          phase={phase}
          active={active}
          bars={bars}
          height={height}
          color={COLORS.cyan}
          inactiveColor={inactiveColor}
        />
      </View>
    );
  }

  return (
    <View style={[styles.row, { height }]} accessibilityLabel="Live voice waveform">
      {Array.from({ length: bars }, (_, index) => (
        <WaveBar
          key={index}
          index={index}
          bars={bars}
          height={height}
          active={active}
          metering={metering}
          phase={phase}
        />
      ))}
    </View>
  );
});

const WaveBar = memo(function WaveBar({
  index,
  bars,
  height,
  active,
  metering,
  phase,
}: {
  index: number;
  bars: number;
  height: number;
  active: boolean;
  metering: SharedValue<number>;
  phase: SharedValue<number>;
}) {
  const styles = useStyles(makeStyles);
  const animatedStyle = useAnimatedStyle(() => {
    const wave = (Math.sin((phase.value + index / bars) * Math.PI * 2) + 1) / 2;
    const envelope = active ? 0.12 + metering.value * (0.42 + wave * 0.76) : 0.16;
    return {
      height: Math.max(3, Math.min(height, height * envelope)),
      backgroundColor: active
        ? COLORS.cyan
        : PALETTE_ID === "mono"
          ? "rgba(231,233,234,0.45)"
          : "rgba(150,150,170,0.55)",
      opacity: active ? 0.76 + wave * 0.24 : 0.72,
    };
  });

  return <Animated.View style={[styles.bar, animatedStyle]} />;
});

const makeStyles = () =>
  StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", gap: 2 },
    bar: { width: 2.5, borderRadius: 2 },
  });
