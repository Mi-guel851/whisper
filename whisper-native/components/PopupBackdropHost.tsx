import { useEffect, useSyncExternalStore } from "react";
import { Platform, StyleSheet, View } from "react-native";
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { BlurView } from "@/lib/safeBlur";
import type { BlurTargetRef } from "@/lib/blurTargetContext";
import { hasPopupBackdrop, subscribePopupBackdrop } from "@/lib/popupBackdrop";

/** Blur the main window beneath transparent native dialogs. When the last
 * visible dialog closes, remove the layer immediately: a missed animation
 * completion must never leave the entire application dimmed. */
export function PopupBackdropHost({ target: _target }: { target: BlurTargetRef }) {
  const open = useSyncExternalStore(subscribePopupBackdrop, hasPopupBackdrop, () => false);
  const reduced = useReducedMotion();
  const opacity = useSharedValue(0);
  useEffect(() => {
    if (open) opacity.value = withTiming(1, { duration: reduced ? 0 : 120 });
    else { cancelAnimation(opacity); opacity.value = 0; }
    return () => cancelAnimation(opacity);
  }, [open, reduced, opacity]);
  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));
  if (!open) return null;
  return (
    <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.layer, fade]}>
      {/* One capture is enough: the page is static while a dialog is up, and a
          live-updating full-window blur would re-capture on every frame. */}
      <BlurView allowLiveBlur autoUpdate={false} intensity={12} tint="dark" style={StyleSheet.absoluteFill} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: Platform.OS === "android" && Number(Platform.Version) < 31 ? "transparent" : "rgba(0,0,0,0.25)" }]} />
    </Animated.View>
  );
}
const styles = StyleSheet.create({ layer: { ...StyleSheet.absoluteFill, zIndex: 96, elevation: 96 } });
