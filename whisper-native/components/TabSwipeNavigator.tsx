import { usePathname } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { I18nManager, Platform, StyleSheet, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { vibrate } from "@/lib/haptics";
import { tabFromPathname } from "@/lib/navigation";
import { openTab } from "@/lib/navigationActions";
import { useReducedMotion } from "@/lib/reducedMotion";
import { SPRINGS } from "@/lib/springs";
import {
  TAB_SWIPE,
  isTabSwipeEnabled,
  tabForSwipe,
  type TabSwipeDirection,
} from "@/lib/tabSwipe";
import { getSwipeBackBlockedSnapshot, subscribeSwipeBackBlocked } from "@/lib/swipeBackGate";

/**
 * WHISPER NATIVE — Snapchat-style horizontal tab navigation.
 *
 * Mounted by the root stack's `screenLayout` around the `(tabs)` route only.
 * A swipe starting in the left or right edge corridor switches to the adjacent
 * native tab in `NATIVE_TABS` order (Home → Discover → Inbox → Whispers →
 * Profile), through `openTab` so there is always exactly one native dock.
 *
 * Gesture ownership (see lib/tabSwipe.ts for the pure policy):
 *   - Touch-down outside the corridors, inside the bottom dock region, under
 *     an open overlay (`swipeBackGate`), in reduced-motion mode, or on a
 *     non-tab route FAILS the pan before activation. Horizontal rails,
 *     vertical scrolls, sheets, the native dock and Android's OS back strip
 *     keep their touches untouched.
 *   - Vertical dominance (failOffsetY) also fails the pan.
 *   - An activating swipe gives a bounded, UI-thread peek in the drag
 *     direction; release past the distance/flick thresholds calls `openTab`
 *     on the JS side once, with a short cooldown so one gesture cannot skip
 *     two tabs. A short drag springs home.
 *
 * iOS gets the same behaviour so both platforms feel identical; pushed
 * screens are untouched (iOS keeps UIKit's interactive pop and Android keeps
 * SwipeBackScreen's edge back pan).
 */

const SETTLE = SPRINGS.sheet;

export function TabSwipeNavigator({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { width, height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const blocked = useSyncExternalStore(
    subscribeSwipeBackBlocked,
    getSwipeBackBlockedSnapshot,
    getSwipeBackBlockedSnapshot,
  );

  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const mountedRef = useRef(true);
  const lastSwitchRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const translateX = useSharedValue(0);
  const baseX = useSharedValue(0);
  const travel = useSharedValue(0);
  const widthShared = useSharedValue(width);
  const heightShared = useSharedValue(height);
  const enabledShared = useSharedValue(false);
  const androidShared = useSharedValue(Platform.OS === "android");
  const rtlShared = useSharedValue(I18nManager.isRTL);
  const dirShared = useSharedValue(1);
  const zoneShared = useSharedValue(0); // 1 = previous tab, 2 = next tab

  useEffect(() => {
    widthShared.value = width;
    heightShared.value = height;
  }, [width, height, widthShared, heightShared]);

  useEffect(() => {
    enabledShared.value = isTabSwipeEnabled({ pathname, blocked, reducedMotion: reduced });
  }, [blocked, enabledShared, pathname, reduced]);

  useEffect(() => {
    return () => cancelAnimation(translateX);
  }, [translateX]);

  /* Settle the peek back to zero once the native tab switch commits. */
  useEffect(() => {
    translateX.value = withSpring(0, SETTLE);
    travel.value = 0;
  }, [pathname, translateX, travel]);

  const commitTabSwipe = useCallback((direction: TabSwipeDirection) => {
    if (!mountedRef.current) return;
    const now = Date.now();
    if (now - lastSwitchRef.current < TAB_SWIPE.cooldownMs) return;
    const current = tabFromPathname(pathnameRef.current);
    const target = tabForSwipe(current, direction);
    if (!target || target === current) return;
    lastSwitchRef.current = now;
    vibrate("tap");
    openTab(target, { pathname: pathnameRef.current });
  }, []);

  const pan = useMemo(() => {
    const activation = TAB_SWIPE.activationOffset;
    return Gesture.Pan()
      .activeOffsetX([-activation, activation])
      .failOffsetY([-TAB_SWIPE.failOffsetY, TAB_SWIPE.failOffsetY])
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
        /* Shared values are read inline, never assigned to locals, matching
           the worklet invariant in tests/native-migration-invariants.test.mjs.
           The corridor geometry is the worklet form of `tabSwipeZone`. */
        if (
          widthShared.value <= 0 ||
          heightShared.value <= 0 ||
          touch.absoluteY <= TAB_SWIPE.topReserve ||
          touch.absoluteY >= heightShared.value - TAB_SWIPE.dockReserve
        ) {
          stateManager.fail();
          return;
        }
        const leftStart = androidShared.value ? TAB_SWIPE.androidBackReserve : 0;
        const leftEnd = leftStart + TAB_SWIPE.edgeWidth;
        if (touch.absoluteX >= leftStart && touch.absoluteX <= leftEnd) {
          zoneShared.value = rtlShared.value ? 2 : 1;
          dirShared.value = rtlShared.value ? -1 : 1;
          return;
        }
        if (
          touch.absoluteX >= widthShared.value - TAB_SWIPE.edgeWidth &&
          touch.absoluteX <= widthShared.value
        ) {
          zoneShared.value = rtlShared.value ? 1 : 2;
          dirShared.value = rtlShared.value ? 1 : -1;
          return;
        }
        stateManager.fail();
      })
      .onStart(() => {
        cancelAnimation(translateX);
        baseX.value = translateX.value;
        travel.value = 0;
      })
      .onUpdate((event) => {
        /* Raw finger travel drives the commit decision; the visual drag is
           bounded so the peek stays subtle while the native switch does the
           real page move. Worklet form of `clampTabSwipeDrag`. */
        const raw = Math.max(0, baseX.value * dirShared.value + dirShared.value * event.translationX);
        travel.value = Math.min(widthShared.value * 2, raw);
        const capped =
          raw <= TAB_SWIPE.maxDrag
            ? raw
            : Math.min(
                TAB_SWIPE.maxDrag + TAB_SWIPE.overshootCap,
                TAB_SWIPE.maxDrag + (raw - TAB_SWIPE.maxDrag) * TAB_SWIPE.rubberBand,
              );
        translateX.value = dirShared.value * capped;
      })
      .onEnd((event) => {
        const velocity = Math.max(0, dirShared.value * event.velocityX);
        const completes =
          widthShared.value > 0 &&
          (travel.value >= widthShared.value * TAB_SWIPE.completeDistanceRatio ||
            (travel.value >= TAB_SWIPE.minFlickDistance &&
              velocity >= TAB_SWIPE.minFlickVelocity &&
              travel.value + velocity * TAB_SWIPE.projectionTime >=
                widthShared.value * TAB_SWIPE.completeProjectionRatio));
        travel.value = 0;
        if (completes) {
          translateX.value = withSpring(dirShared.value * TAB_SWIPE.maxDrag, SETTLE);
          runOnJS(commitTabSwipe)(zoneShared.value === 1 ? "previous" : "next");
        } else {
          translateX.value = withSpring(0, SETTLE);
        }
      })
      .onFinalize((_event, success) => {
        if (!success) {
          travel.value = 0;
          translateX.value = withSpring(0, SETTLE);
        }
      });
  }, [
    androidShared,
    baseX,
    commitTabSwipe,
    dirShared,
    enabledShared,
    heightShared,
    rtlShared,
    travel,
    translateX,
    widthShared,
    zoneShared,
  ]);

  const screenStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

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
