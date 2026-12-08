import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Platform, StyleSheet, View } from "react-native";
import Animated, { cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { BlurView } from "@/lib/safeBlur";
import type { BlurTargetRef } from "@/lib/blurTargetContext";
import { hasPopupBackdrop, subscribePopupBackdrop } from "@/lib/popupBackdrop";

/** Native Modal is a separate window. Sample the page in its own window,
 * below the dialog; sampling inside the dialog cannot see through that window.
 * A single lease-counted layer also avoids stacking grey washes for nested sheets. */
export function PopupBackdropHost({ target: _target }: { target: BlurTargetRef }) {
  const open = useSyncExternalStore(subscribePopupBackdrop, hasPopupBackdrop, () => false);
  const reduced = useReducedMotion();
  const opacity = useSharedValue(0);
  const [mounted, setMounted] = useState(open);
  const generation = useRef(0);
  const finish = useCallback((ticket: number) => {
    if (generation.current === ticket) setMounted(false);
  }, []);
  useEffect(() => {
    const ticket = ++generation.current;
    if (open) setMounted(true);
    opacity.value = withTiming(open ? 1 : 0, { duration: reduced ? 0 : open ? 120 : 100 }, (done) => {
      "worklet";
      if (done && !open) runOnJS(finish)(ticket);
    });
    return () => { cancelAnimation(opacity); };
  }, [open, reduced, opacity, finish]);
  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));
  if (!open && !mounted) return null;
  return (
    <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.layer, fade]}>
      <BlurView allowLiveBlur intensity={12} tint="dark" style={StyleSheet.absoluteFill} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: Platform.OS === "android" && Number(Platform.Version) < 31 ? "transparent" : "rgba(0,0,0,0.25)" }]} />
    </Animated.View>
  );
}
const styles = StyleSheet.create({ layer: { ...StyleSheet.absoluteFill, zIndex: 96, elevation: 96 } });
