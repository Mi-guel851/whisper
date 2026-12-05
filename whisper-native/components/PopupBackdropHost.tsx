import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Platform, StyleSheet, View } from "react-native";
import Animated, { cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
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
  /* Reanimated, not core `Animated`, and no watchdog.
   *
   * This used to be `Animated.timing` from react-native with a `setTimeout`
   * that unmounted the layer 210ms later "in case the animation never finished".
   * Both halves were wrong: core Animated puts the fade on the JS thread (on a
   * screen that is already mounting a sheet), and a timeout is a second, racing
   * owner of the same lifecycle. Reanimated's completion callback fires on the
   * UI thread whether or not JS is busy, which is the only reliable "the fade is
   * over" signal. */
  const opacity = useSharedValue(open ? 1 : 0);
  const [mounted, setMounted] = useState(open);
  const desired = useRef(open);
  desired.current = open;
  const generation = useRef(0);

  useEffect(() => {
    const ticket = ++generation.current;
    if (open) setMounted(true);
    if (reduced) {
      cancelAnimation(opacity);
      opacity.value = open ? 1 : 0;
      if (!open) setMounted(false);
      return;
    }
    opacity.value = withTiming(open ? 1 : 0, { duration: open ? 100 : 90 }, (finished) => {
      "worklet";
      /* The only place the layer is allowed to disappear: a finished fade-out
         that has not been superseded by a reopen. */
      if (finished && !desired.current) {
        runOnJS(setMounted)(false);
      }
    });
    return () => {
      generation.current++;
      cancelAnimation(opacity);
    };
  }, [open, opacity, reduced]);

  const layerStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  if (!open && !mounted) return null;
  return <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.layer, layerStyle]}>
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
