import React, { memo, useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { COLORS, useStyles } from "@/lib/theme";

/**
 * A live, UI-thread waveform for microphone capture.
 *
 * Expo's meter updates about ten times per second. Those samples only change a
 * shared value; a repeating UI-thread phase animates the bars between samples,
 * so the visual stays fluid without copying an array or repainting the chat on
 * every meter callback.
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

  useEffect(() => {
    if (active) {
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
}, [active, phase]);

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
      backgroundColor: active ? COLORS.cyan : "rgba(150,150,170,0.55)",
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
