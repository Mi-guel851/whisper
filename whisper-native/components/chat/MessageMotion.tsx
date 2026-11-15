import { useEffect, useRef, type ReactNode } from "react";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { claimArrival } from "@/lib/chatMotion";

/** Small UI-thread transforms only; historical/recycled rows never replay. */
export function MessageArrival({ id, createdAt, readyAt, active, children }: { id: string; createdAt: string; readyAt: number; active: boolean; children: ReactNode }) {
  const reduced = useReducedMotion(), progress = useSharedValue(1);
  useEffect(() => {
    cancelAnimation(progress);
    if (active && !reduced && claimArrival(id, createdAt, readyAt)) {
      progress.value = 0;
      progress.value = withTiming(1, { duration: 210, easing: Easing.out(Easing.cubic) });
    } else progress.value = 1;
    return () => cancelAnimation(progress);
  }, [id, createdAt, readyAt, active, reduced, progress]);
  const style = useAnimatedStyle(() => ({ opacity: .7 + .3 * progress.value, transform: [{ translateY: 8 * (1 - progress.value) }, { scale: .985 + .015 * progress.value }] }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

/** Pop only when the reaction summary changes, never on scroll/remount. */
export function ReactionMotion({ signature, children }: { signature: string; children: ReactNode }) {
  const reduced = useReducedMotion(), scale = useSharedValue(1), previous = useRef(signature);
  useEffect(() => {
    if (previous.current !== signature && !reduced) {
      scale.value = .9;
      scale.value = withSpring(1, { stiffness: 230, damping: 22, mass: .65, overshootClamping: true });
    }
    previous.current = signature;
    return () => cancelAnimation(scale);
  }, [signature, reduced, scale]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return <Animated.View style={style}>{children}</Animated.View>;
}
