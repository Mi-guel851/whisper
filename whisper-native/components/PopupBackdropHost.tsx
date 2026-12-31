import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState, StyleSheet } from "react-native";
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { MOTION_TIMING } from "@/lib/motion";
import { POPUP_SCRIM, forceReleasePopupBackdrops, hasPopupBackdrop, subscribePopupBackdrop } from "@/lib/popupBackdrop";

/**
 * The single popup scrim, in the main window under every transparent
 * native dialog: one rgba(0,0,0,0.5) film, nothing else.
 *
 * There is deliberately NO blur here (2026-12-31: the deferred blur plate
 * could capture black, stack with per-surface dims, or leave a
 * RenderEffect on the app content — the whole app went black behind a
 * popup and stayed that way). Blur lives only inside chat. A plain scrim
 * cannot capture, cannot frost the page, and costs one composited layer.
 *
 * Lifecycle guarantees, so the scrim can never persist or block:
 *   - pointerEvents="none" always: touches belong to the dialog window
 *     above it (tap-to-dismiss lives there), never to this layer.
 *   - On close it fades out with the slide-down exit (effects-default timing), then a hard
 *     timer unmounts it — a missed animation callback cannot leave the
 *     app dimmed.
 *   - Backgrounding force-releases every lease and clears retention, so
 *     returning to the app can never reveal a stale backdrop.
 *   - Rapid close/reopen cancels the pending unmount; the newest lease
 *     state always wins.
 */
export function PopupBackdropHost() {
  const open = useSyncExternalStore(subscribePopupBackdrop, hasPopupBackdrop, () => false);
  const reduced = useReducedMotion();
  const opacity = useSharedValue(0);
  /* Stay mounted through the fade-out so panels slide down over a scrim
     that is dissolving in sync, not a suddenly-sharp page. */
  const [retained, setRetained] = useState(open);
  useEffect(() => {
    if (open) {
      setRetained(true);
      opacity.value = withTiming(1, reduced ? MOTION_TIMING.instant : MOTION_TIMING.fast);
      return undefined;
    }
    opacity.value = withTiming(0, reduced ? MOTION_TIMING.instant : MOTION_TIMING.default);
    const timer = setTimeout(() => {
      cancelAnimation(opacity);
      opacity.value = 0;
      setRetained(false);
    }, reduced ? 30 : 260);
    return () => clearTimeout(timer);
  }, [open, reduced, opacity]);
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") return;
      forceReleasePopupBackdrops();
      cancelAnimation(opacity);
      opacity.value = 0;
      setRetained(false);
    });
    return () => listener.remove();
  }, [opacity]);
  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));
  if (!open && !retained) return null;
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.layer, fade]}
    />
  );
}
const styles = StyleSheet.create({
  layer: { ...StyleSheet.absoluteFill, zIndex: 96, elevation: 96, backgroundColor: POPUP_SCRIM },
});
