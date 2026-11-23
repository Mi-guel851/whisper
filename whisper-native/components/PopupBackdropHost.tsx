import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Animated, Platform, StyleSheet, View } from "react-native";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { BlurView } from "@/lib/safeBlur";
import type { BlurTargetRef } from "@/lib/blurTargetContext";
import { BLUR_REDUCTION, popupScrim } from "@/lib/blur";
import { hasPopupBackdrop, subscribePopupBackdrop, supportsPopupBlur } from "@/lib/popupBackdrop";
import { useForegroundSurface } from "@/lib/useForegroundSurface";
import { GLASS, useStyles } from "@/lib/theme";

/** A single low-intensity main-window pass, behind every native dialog window.
 * Blur radius is fixed. Only opacity animates, on the native driver. */
export function PopupBackdropHost({ target }: { target: BlurTargetRef }) {
  const open = useSyncExternalStore(subscribePopupBackdrop, hasPopupBackdrop, () => false);
  const foreground = useForegroundSurface();
  const reduced = useReducedMotion();
  const styles = useStyles(makeStyles);
  const opacity = useRef(new Animated.Value(0)).current;
  const generation = useRef(0);
  const [mounted, setMounted] = useState(open);

  useEffect(() => {
    const ticket = ++generation.current;
    opacity.stopAnimation();
    if (open) setMounted(true);
    const finish = () => {
      if (ticket === generation.current && !open) setMounted(false);
    };
    if (reduced) {
      opacity.setValue(open ? 1 : 0);
      finish();
      return;
    }
    Animated.timing(opacity, { toValue: open ? 1 : 0, duration: open ? 100 : 90, useNativeDriver: true }).start(finish);
    const watchdog = open ? undefined : setTimeout(finish, 210);
    return () => {
      generation.current++;
      if (watchdog) clearTimeout(watchdog);
      opacity.stopAnimation();
    };
  }, [open, opacity, reduced]);

  if (!open && !mounted) return null;
  return <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.layer, { opacity }]}>
    {foreground && supportsPopupBlur(Platform.OS, Platform.Version) ? <BlurView
      allowLiveBlur
      blurTarget={target}
      intensity={14}
      tint={Platform.OS === "android" && GLASS.tint === "dark" ? "systemUltraThinMaterialDark" : GLASS.tint}
      blurMethod="dimezisBlurViewSdk31Plus"
      blurReductionFactor={BLUR_REDUCTION}
      style={StyleSheet.absoluteFill}
    /> : null}
    <View style={[StyleSheet.absoluteFill, styles.wash]} />
  </Animated.View>;
}

const makeStyles = () => StyleSheet.create({
  layer: { ...StyleSheet.absoluteFill, zIndex: 96, elevation: 96 },
  wash: { backgroundColor: popupScrim(GLASS.tint === "dark") },
});
