import { useCallback, useEffect, useRef, useState } from "react";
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
  const visibleRef = useRef(visible);
  const transitionRef = useRef(0);
  visibleRef.current = visible;

  const finishClose = useCallback((transition: number) => {
    /* Animation callbacks cross back to JS asynchronously. Ignore an outro
       that belongs to an earlier close if the popup has since reopened. */
    if (transition !== transitionRef.current || visibleRef.current) return;
    setMounted(false);
  }, []);

  useEffect(() => {
    const transition = ++transitionRef.current;
    if (visible) {
      setMounted(true);
      progress.value = withTiming(1, { duration: POPUP_OPEN_MS, easing: Easing.out(Easing.cubic) });
      return () => {
        if (transitionRef.current === transition) transitionRef.current += 1;
      };
    }

    progress.value = withTiming(0, { duration: POPUP_CLOSE_MS, easing: Easing.in(Easing.cubic) }, (finished) => {
      if (finished) runOnJS(finishClose)(transition);
    });

    /* THE WATCHDOG.
       `mounted` was only ever cleared from the animation callback above. A
       `withTiming` that never reports `finished` — an interrupted animation, a
       shared value torn down by a remount mid-close, a screen unmounted while
       the fade was running, the app backgrounded between the two — left the
       Modal mounted at a partial opacity over the app with nothing left to
       dismiss it. The watchdog still guarantees a close, but it shares the
       transition token so a stale timer cannot hide a newly reopened popup. */
    const watchdog = setTimeout(() => finishClose(transition), POPUP_CLOSE_MS + 140);
    return () => {
      clearTimeout(watchdog);
      if (transitionRef.current === transition) transitionRef.current += 1;
    };
  }, [visible, progress, finishClose]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const popStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scale: 0.96 + progress.value * 0.04 }],
  }));

  /* `visible` mounts the Modal in the same React commit; the state flag is only
     needed to keep it present during the closing fade. */
  return { mounted: visible || mounted, backdropStyle, popStyle };
}
