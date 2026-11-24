import { cancelAnimation } from "react-native-reanimated";
import React, { useEffect, useState, type ReactNode } from "react";
import { View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useReducedMotion } from "@/components/ui/useReducedMotion";

/** Keeps the contents measurable while animating their container, without exposing
 * collapsed controls to VoiceOver or TalkBack. */
export function AnimatedDisclosure({ open, children }: { open: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  const [contentHeight, setContentHeight] = useState(0);
  const height = useSharedValue(0);
  useEffect(() => {
    height.value = withTiming(open ? contentHeight : 0, { duration: reduced ? 0 : 250 });
  
return () => { cancelAnimation(height); };
}, [open, contentHeight, reduced, height]);
  const style = useAnimatedStyle(() => ({ height: height.value }));
  return <Animated.View style={[{ overflow: "hidden" }, style]} accessibilityElementsHidden={!open} importantForAccessibility={open ? "auto" : "no-hide-descendants"}>
    <View onLayout={event => setContentHeight(event.nativeEvent.layout.height)} style={{ position: "absolute", top: 0, left: 0, right: 0 }}>{children}</View>
  </Animated.View>;
}
