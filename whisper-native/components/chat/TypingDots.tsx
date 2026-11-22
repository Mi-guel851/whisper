import { useCallback } from "react";
import { View } from "react-native";
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from "react-native-reanimated";
import { useFocusedAnimation } from "@/lib/useFocusedAnimation";
import { COLORS } from "@/lib/theme";

function Dot({ index }: { index: number }) {
  const phase = useSharedValue(0);
  const start = useCallback(() => {
    phase.value = withDelay(index * 140, withRepeat(withSequence(withTiming(1, { duration: 300 }), withTiming(0, { duration: 300 }), withTiming(0, { duration: 350 })), -1));
  }, [index, phase]);
  const stop = useCallback(() => { cancelAnimation(phase); phase.value = 0; }, [phase]);
  useFocusedAnimation(start, stop);
  const style = useAnimatedStyle(() => ({ opacity: 0.4 + phase.value * 0.6, transform: [{ translateY: -3 * phase.value }] }));
  return <Animated.View style={[{ width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.subtle }, style]} />;
}
/** Three UI-thread dots; no frame-driven React updates or JS timer loop. */
export function TypingDots() {
  return <View accessibilityLabel="Typing" style={{ flexDirection: "row", alignItems: "center", gap: 5 }}><Dot index={0} /><Dot index={1} /><Dot index={2} /></View>;
}
