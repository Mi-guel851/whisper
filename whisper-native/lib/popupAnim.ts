import { useEffect, useState } from "react";
import { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

/**
 * THE GLOBAL POPUP ANIMATION — one timing for every popup in the app.
 *
 * Every popup fades in over 110ms and out over 90ms: fast enough to feel
 * instant, slow enough to read as a transition rather than a blink. Popups
 * that previously relied on the Modal's native fade (200ms+, unconfigurable)
 * or that unmounted instantly with no fade at all now all funnel through
 * `usePopupFade`, so open/close timing is one decision, in one file.
 */

export const POPUP_OPEN_MS = 110;
export const POPUP_CLOSE_MS = 90;

/**
 * Drives a visibility boolean into a mounted flag plus backdrop + card
 * animation styles. Use with `animationType="none"` on the Modal — the hook
 * owns the whole transition, including the 90ms fade-out before unmount.
 *
 * @example
 * const { mounted, backdropStyle, popStyle } = usePopupFade(visible);
 * if (!mounted) return null;
 * return (
 *   <Modal transparent visible={mounted} animationType="none" ...>
 *     <Animated.View style={[styles.backdrop, backdropStyle]}>...</Animated.View>
 *     <Animated.View style={[styles.card, popStyle]}>...</Animated.View>
 *   </Modal>
 * );
 */
export function usePopupFade(visible: boolean) {
  const progress = useSharedValue(0);
  const [mounted, setMounted] = useState(visible);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.value = withTiming(1, { duration: POPUP_OPEN_MS, easing: Easing.out(Easing.cubic) });
      return;
    }
    progress.value = withTiming(0, { duration: POPUP_CLOSE_MS, easing: Easing.in(Easing.cubic) }, (finished) => {
      if (finished) runOnJS(setMounted)(false);
    });
  }, [visible, progress]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const popStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scale: 0.96 + progress.value * 0.04 }],
  }));

  return { mounted, backdropStyle, popStyle };
}
