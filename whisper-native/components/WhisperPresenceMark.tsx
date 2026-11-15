import { useCallback } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withSequence, withTiming } from "react-native-reanimated";
import { GhostMark } from "./Logo";

export function WhisperPresenceMark() {
  const reduced = useReducedMotion();
  const progress = useSharedValue(0);
  useFocusEffect(useCallback(() => {
    const stop = () => { cancelAnimation(progress); progress.value = 0; };
    const start = () => { stop(); if (!reduced) progress.value = withRepeat(withSequence(withTiming(1, { duration: 2500, easing: Easing.inOut(Easing.quad) }), withTiming(0, { duration: 2500, easing: Easing.inOut(Easing.quad) })), -1, false); };
    if (AppState.currentState === "active") start();
    const subscription = AppState.addEventListener("change", state => { if (state === "active") start(); else stop(); });
    return () => { subscription.remove(); stop(); };
  }, [progress, reduced]));
  const motion = useAnimatedStyle(() => ({ opacity: .85 + progress.value * .15, transform: [{ translateY: -2 * progress.value }, { scale: 1 + .06 * progress.value }] }));
  return <Animated.View style={motion} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><GhostMark size={24} /></Animated.View>;
}
