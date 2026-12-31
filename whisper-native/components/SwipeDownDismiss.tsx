import { router, usePathname } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { StyleSheet, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { useReducedMotion } from "@/lib/reducedMotion";
import { MOTION } from "@/lib/motion";
import { claimSwipeBack, isSwipeBackRoute } from "@/lib/swipeBack";
import { getSwipeBackBlockedSnapshot, subscribeSwipeBackBlocked } from "@/lib/swipeBackGate";
import { SWIPE_DOWN, isSwipeDownRoute } from "@/lib/swipeDown";
import { clampSheetVelocity } from "@/lib/sheetPhysics";

/**
 * WHISPER NATIVE — Snapchat-style pull-down dismiss for modal pages.
 *
 * Mounted by `app/_layout.tsx#screenWithAssistant` around Settings, Coins,
 * Composer, Change password and Whisper. A downward drag starting in the top
 * band (below the status bar, inside the side margins) translates the page on
 * the UI thread and pops through `claimSwipeBack()` past the thresholds in
 * lib/swipeDown.ts. Everywhere else — ScrollViews, lists, buttons, edge back —
 * keeps its native touch behaviour.
 */
const SETTLE = MOTION.spatial.default;

export function SwipeDownDismiss({
  children,
  routeName,
}: {
  children: React.ReactNode;
  routeName?: string;
}) {
  const eligible = isSwipeDownRoute(routeName) && isSwipeBackRoute(routeName);
  const reduced = useReducedMotion();
  const blocked = useSyncExternalStore(
    subscribeSwipeBackBlocked,
    getSwipeBackBlockedSnapshot,
    getSwipeBackBlockedSnapshot,
  );
  const pathname = usePathname();
  const { width, height } = useWindowDimensions();

  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const translateY = useSharedValue(0);
  const baseY = useSharedValue(0);
  const travel = useSharedValue(0);
  const widthShared = useSharedValue(width);
  const heightShared = useSharedValue(height);
  const enabledShared = useSharedValue(false);

  useEffect(() => {
    widthShared.value = width;
    heightShared.value = height;
  }, [width, height, widthShared, heightShared]);

  useEffect(() => {
    let canGoBack = false;
    try {
      const candidate = router as unknown as { canGoBack?: () => boolean };
      canGoBack = typeof candidate.canGoBack === "function" ? candidate.canGoBack() : false;
    } catch {
      canGoBack = false;
    }
    enabledShared.value = eligible && !reduced && !blocked && canGoBack;
  }, [blocked, eligible, enabledShared, pathname, reduced]);

  useEffect(() => {
    return () => cancelAnimation(translateY);
  }, [translateY]);

  useEffect(() => {
    translateY.value = withSpring(0, SETTLE);
    travel.value = 0;
  }, [pathname, translateY, travel]);

  const completeDismiss = useCallback(() => {
    if (!mountedRef.current || !claimSwipeBack()) return;
    const before = pathnameRef.current;
    try {
      router.back();
    } catch {
      return;
    }
    setTimeout(() => {
      if (mountedRef.current && pathnameRef.current === before) {
        translateY.value = withSpring(0, SETTLE);
      }
    }, 450);
  }, [translateY]);

  const pan = useMemo(() => {
    return Gesture.Pan()
      .activeOffsetY([SWIPE_DOWN.activationOffset, Number.MAX_SAFE_INTEGER])
      .failOffsetX([-SWIPE_DOWN.failOffsetX, SWIPE_DOWN.failOffsetX])
      .onTouchesDown((event, stateManager) => {
        if (!enabledShared.value) {
          stateManager.fail();
          return;
        }
        const touch = event.allTouches[0];
        if (!touch) {
          stateManager.fail();
          return;
        }
        /* Shared values are read inline, never assigned to locals (the repo
           worklet invariant in tests/native-migration-invariants.test.mjs). */
        if (
          touch.absoluteY < SWIPE_DOWN.topReserve ||
          touch.absoluteY > SWIPE_DOWN.topReserve + SWIPE_DOWN.edgeHeight ||
          touch.absoluteX < SWIPE_DOWN.sideReserve ||
          touch.absoluteX > widthShared.value - SWIPE_DOWN.sideReserve
        ) {
          stateManager.fail();
        }
      })
      .onStart(() => {
        cancelAnimation(translateY);
        baseY.value = translateY.value;
        travel.value = 0;
      })
      .onUpdate((event) => {
        const raw = Math.max(0, baseY.value + event.translationY);
        travel.value = Math.min(heightShared.value * 2, raw);
        const capped =
          raw <= SWIPE_DOWN.maxDrag
            ? raw
            : Math.min(
                SWIPE_DOWN.maxDrag + SWIPE_DOWN.overshootCap,
                SWIPE_DOWN.maxDrag + (raw - SWIPE_DOWN.maxDrag) * SWIPE_DOWN.rubberBand,
              );
        translateY.value = capped;
      })
      .onEnd((event) => {
        const velocity = Math.max(0, event.velocityY);
        const completes =
          heightShared.value > 0 &&
          (travel.value >= heightShared.value * SWIPE_DOWN.completeDistanceRatio ||
            (travel.value >= SWIPE_DOWN.minFlickDistance &&
              velocity >= SWIPE_DOWN.minFlickVelocity &&
              travel.value + velocity * SWIPE_DOWN.projectionTime >=
                heightShared.value * SWIPE_DOWN.completeProjectionRatio));
        travel.value = 0;
        /* Velocity inheritance (Phase B): the release throw seeds the
           settle/dismiss spring, clamped like every sheet surface. */
        const inherited = clampSheetVelocity(event.velocityY);
        if (completes) {
          translateY.value = withSpring(SWIPE_DOWN.maxDrag, { ...SETTLE, velocity: inherited });
          runOnJS(completeDismiss)();
        } else {
          translateY.value = withSpring(0, { ...SETTLE, velocity: inherited });
        }
      })
      .onFinalize((_event, success) => {
        if (!success) {
          travel.value = 0;
          translateY.value = withSpring(0, SETTLE);
        }
      });
  }, [baseY, completeDismiss, enabledShared, heightShared, travel, translateY, widthShared]);

  const screenStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  if (!eligible || reduced) return <>{children}</>;

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[styles.root, screenStyle]} collapsable={false}>
        {children}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
