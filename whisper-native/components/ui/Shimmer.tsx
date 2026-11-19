import { useFocusedAnimation } from "@/lib/useFocusedAnimation";
import React, { useCallback, useState } from "react";
import {
  StyleSheet,
  View,
  type DimensionValue,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { LinearGradient } from "expo-linear-gradient";

/**
 * WHISPER NATIVE 3.0 — Premium Shimmer Effect
 * Spec compliant: 1.2s linear loop, a translucent band sweeping left to right.
 *
 * The band travels the placeholder's own measured width — a fixed
 * pixel offset drifts out of step on wide rows (tablets, landscape)
 * and stalls on narrow ones.
 */

interface ShimmerProps {
  style?: StyleProp<ViewStyle>;
  width?: DimensionValue;
  height?: DimensionValue;
  borderRadius?: number;
}

export function Shimmer({ style, width = "100%", height = 20, borderRadius = 8 }: ShimmerProps) {
  const [measured, setMeasured] = useState(0);
  const progress = useSharedValue(0);

  const start = useCallback(() => {
    progress.value = 0;
    progress.value = withRepeat(withTiming(1, { duration: 1200, easing: Easing.linear }), -1, false);
  }, [progress]);
  const stop = useCallback(() => { cancelAnimation(progress); progress.value = 0; }, [progress]);
  useFocusedAnimation(start, stop, measured > 0);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -measured + progress.value * measured * 2 }],
  }));

  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (next > 0 && next !== measured) setMeasured(next);
  };

  return (
    <View
      onLayout={onLayout}
      style={[styles.container, { width, height, borderRadius }, style]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View style={[StyleSheet.absoluteFill, animatedStyle]}>
        <LinearGradient
          colors={["rgba(255,255,255,0.08)", "rgba(255,255,255,0.18)", "rgba(255,255,255,0.08)"]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: "rgba(255,255,255,0.05)",
    overflow: "hidden",
  },
});
