import { LinearGradient } from "expo-linear-gradient";
import { usePathname } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { I18nManager, Platform, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { haptic } from "@/lib/haptics";
import { TAB_NAMES, tabFromPathname } from "@/lib/navigation";
import { openTab } from "@/lib/navigationActions";
import { useReducedMotion } from "@/lib/reducedMotion";
import { MOTION } from "@/lib/motion";
import { getSwipeBackBlockedSnapshot, subscribeSwipeBackBlocked } from "@/lib/swipeBackGate";
import {
  TAB_SWIPE,
  TAB_SWIPE_LABELS,
  adjacentTabs,
  isTabSwipeEnabled,
  tabForSwipe,
  tabSwipeMaxDrag,
  type TabSwipeDirection,
} from "@/lib/tabSwipe";
import { getTabSwipeYieldSnapshot, subscribeTabSwipeYield } from "@/lib/tabSwipeGate";
import { COLORS, GRADIENT_COLORS, usePaletteSubscription } from "@/lib/theme";

/**
 * WHISPER NATIVE — Snapchat-style horizontal tab navigation (phase 2).
 *
 * Mounted by the root stack's `screenLayout` around the `(tabs)` route only,
 * so every tab root (Home, Discover, Inbox, Whispers, Profile) is eligible
 * through this one layer and no pushed screen ever sees it. A horizontal
 * swipe starting anywhere on the page (outside the dock region, the status
 * strip and Android's OS back strips) follows the finger on the UI thread:
 * the current scene translates 1:1 up to the peek cap in `lib/tabSwipe.ts`,
 * then rubber-bands, while an edge strip behind it previews the adjacent
 * tab. Release past the distance/flick thresholds commits through `openTab`
 * — the same native switch a dock tap performs, so selection, badges,
 * keep-alive scroll/state and deep links stay native — with a haptic tick
 * at the threshold crossing and a select tick on commit. A short drag, a
 * hard fling back, or an interrupted gesture springs home.
 *
 * PEEK FIDELITY — THE HONEST LIMIT
 *
 * `NativeTabs` scenes are native-mounted inside `UITabBarController` /
 * `BottomNavigationView`; JS cannot translate the adjacent scene in beside
 * the current one, and the dock is part of the same native host view, so
 * the dock travels with the scene during the peek and springs back as the
 * switch commits. What is achievable without replacing the native host
 * (react-native-pager-view would cost native selection/badges/keep-alive —
 * see `lib/tabSwipe.ts`) is what happens here: finger-following translation
 * of the current scene plus a labelled adjacent-tab preview strip. The
 * commit itself is instant and native, so the strip is a preview, never a
 * second copy of the adjacent page.
 *
 * GESTURE OWNERSHIP (pure policy in lib/tabSwipe.ts)
 *   - Overlay open (sheet/modal/drawer/photo viewer via `swipeBackGate`),
 *     reduced motion, or a non-tab pathname: the pan fails at touch-down.
 *     Conversation swipe-reply/back, calls and auth are pushed routes, so
 *     they are never under this layer at all.
 *   - Touch starting on a horizontal rail, chip row or text input
 *     (`TabSwipeYield` → `lib/tabSwipeGate.ts`): the pan fails before
 *     activation, re-checked on touch-move so the JS touch-down only has
 *     to land before the finger travels the activation offset.
 *   - Vertical dominance (`failOffsetY`) fails the pan; the activation
 *     offset sits above native scroll slop, so vertical lists claim their
 *     touches first and are never hijacked.
 *   - Multi-touch fails / is capped at one pointer (pinch, photo zoom).
 *   - At the first/last tab the drag resists early instead of revealing a
 *     page that does not exist; there is no wrap-around.
 */

const SETTLE = MOTION.spatial.fast;

export function TabSwipeNavigator({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { width, height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const blocked = useSyncExternalStore(
    subscribeSwipeBackBlocked,
    getSwipeBackBlockedSnapshot,
    getSwipeBackBlockedSnapshot,
  );
  /* The peek strip paints from the live palette; subscribe like the dock. */
  usePaletteSubscription();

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
  const travel = useSharedValue(0); // signed raw travel, physical direction
  const crossed = useSharedValue(false);
  const widthShared = useSharedValue(width);
  const heightShared = useSharedValue(height);
  const enabledShared = useSharedValue(false);
  const yieldShared = useSharedValue(false);
  const androidShared = useSharedValue(Platform.OS === "android");
  const rtlShared = useSharedValue(I18nManager.isRTL);
  const tabIndexShared = useSharedValue(-1);

  useEffect(() => {
    widthShared.value = width;
    heightShared.value = height;
  }, [width, height, widthShared, heightShared]);

  useEffect(() => {
    enabledShared.value = isTabSwipeEnabled({ pathname, blocked, reducedMotion: reduced });
    const current = tabFromPathname(pathname);
    tabIndexShared.value = current ? TAB_NAMES.indexOf(current) : -1;
    rtlShared.value = I18nManager.isRTL;
  }, [blocked, enabledShared, pathname, reduced, rtlShared, tabIndexShared]);

  /* Mirror the touch-scoped yield gate into the UI thread without a React
     re-render per rail touch: the pan reads it at touch-down/move. */
  useEffect(() => {
    yieldShared.value = getTabSwipeYieldSnapshot();
    return subscribeTabSwipeYield(() => {
      yieldShared.value = getTabSwipeYieldSnapshot();
    });
  }, [yieldShared]);

  useEffect(() => {
    return () => cancelAnimation(translateX);
  }, [translateX]);

  /* Settle the peek back to zero once the native tab switch commits; the
     incoming scene (and dock) slide home from the peek offset. */
  useEffect(() => {
    translateX.value = withSpring(0, SETTLE);
    travel.value = 0;
    crossed.value = false;
  }, [pathname, crossed, translateX, travel]);

  const thresholdTick = useCallback(() => {
    haptic("threshold");
  }, []);

  const commitTabSwipe = useCallback((direction: TabSwipeDirection) => {
    const settleHome = () => {
      translateX.value = withSpring(0, SETTLE);
    };
    if (!mountedRef.current) return;
    const now = Date.now();
    const current = tabFromPathname(pathnameRef.current);
    const target = tabForSwipe(current, direction);
    if (!target || target === current || now - lastSwitchRef.current < TAB_SWIPE.cooldownMs) {
      settleHome();
      return;
    }
    lastSwitchRef.current = now;
    haptic("selection");
    const before = pathnameRef.current;
    openTab(target, { pathname: before });
    /* If the switch is somehow prevented and this tab is still current
       shortly after, settle home instead of stranding the scene offset.
       A committed switch settles via the pathname effect above. */
    setTimeout(() => {
      if (mountedRef.current && pathnameRef.current === before) settleHome();
    }, 450);
  }, [translateX]);

  const pan = useMemo(() => {
    const activation = TAB_SWIPE.activationOffset;
    const lastTabIndex = TAB_NAMES.length - 1;
    return Gesture.Pan()
      .maxPointers(1)
      .activeOffsetX([-activation, activation])
      .failOffsetY([-TAB_SWIPE.failOffsetY, TAB_SWIPE.failOffsetY])
      .onTouchesDown((event, stateManager) => {
        if (!enabledShared.value || yieldShared.value) {
          stateManager.fail();
          return;
        }
        const touch = event.allTouches[0];
        if (!touch || event.allTouches.length > 1) {
          stateManager.fail();
          return;
        }
        /* Shared values are read inline, never assigned to locals, matching
           the worklet invariant in tests/native-migration-invariants.test.mjs.
           The geometry is the worklet form of `isTabSwipeTouchDownEligible`. */
        if (
          widthShared.value <= 0 ||
          heightShared.value <= 0 ||
          touch.absoluteY <= TAB_SWIPE.topReserve ||
          touch.absoluteY >= heightShared.value - TAB_SWIPE.dockReserve ||
          (androidShared.value &&
            (touch.absoluteX < TAB_SWIPE.androidBackReserve ||
              touch.absoluteX > widthShared.value - TAB_SWIPE.androidBackReserve))
        ) {
          stateManager.fail();
        }
      })
      .onTouchesMove((_event, stateManager) => {
        /* A rail/input claimed this touch after touch-down (its JS
           touch-down lands a frame later), or an overlay opened: fail
           before activation so the child keeps the gesture. */
        if (!enabledShared.value || yieldShared.value) stateManager.fail();
      })
      .onStart(() => {
        cancelAnimation(translateX);
        baseX.value = translateX.value;
        travel.value = 0;
        crossed.value = false;
      })
      .onUpdate((event) => {
        /* Raw signed travel drives the commit decision; the visual drag is
           1:1 to the peek cap, then rubber-banded, with early resistance
           toward a neighbour that does not exist. Worklet form of
           `clampTabSwipeDrag` + `tabSwipeDirectionForTranslation`. */
        const raw = baseX.value + event.translationX;
        travel.value = raw;
        const towardNext = rtlShared.value ? raw > 0 : raw < 0;
        const hasAdjacent = towardNext
          ? tabIndexShared.value >= 0 && tabIndexShared.value < lastTabIndex
          : tabIndexShared.value > 0;
        const cap = hasAdjacent
          ? Math.min(widthShared.value * TAB_SWIPE.maxDragRatio, TAB_SWIPE.maxDragCap)
          : TAB_SWIPE.endResistanceCap;
        const distance = Math.abs(raw);
        const bounded =
          distance <= cap
            ? distance
            : Math.min(
                cap + TAB_SWIPE.overshootCap,
                cap + (distance - cap) * TAB_SWIPE.rubberBand,
              );
        translateX.value = raw < 0 ? -bounded : bounded;
        const pastThreshold =
          hasAdjacent && distance >= widthShared.value * TAB_SWIPE.completeDistanceRatio;
        if (pastThreshold && !crossed.value) {
          crossed.value = true;
          runOnJS(thresholdTick)();
        } else if (!pastThreshold && crossed.value) {
          crossed.value = false;
        }
      })
      .onEnd((event) => {
        /* Worklet form of `shouldSwitchTab`: distance is raw travel along
           the swipe direction, velocity signed along it (a fling back
           arrives negative and can cancel). */
        const distance = Math.abs(travel.value);
        const velocity = (travel.value < 0 ? -1 : 1) * event.velocityX;
        const towardNext = rtlShared.value ? travel.value > 0 : travel.value < 0;
        const hasAdjacent = towardNext
          ? tabIndexShared.value >= 0 && tabIndexShared.value < lastTabIndex
          : tabIndexShared.value > 0;
        const completes =
          hasAdjacent &&
          widthShared.value > 0 &&
          distance > 0 &&
          !(velocity <= -TAB_SWIPE.cancelVelocity && distance < widthShared.value * 0.5) &&
          (distance >= widthShared.value * TAB_SWIPE.completeDistanceRatio ||
            (distance >= TAB_SWIPE.minFlickDistance &&
              velocity >= TAB_SWIPE.minFlickVelocity &&
              distance + velocity * TAB_SWIPE.projectionTime >=
                widthShared.value * TAB_SWIPE.completeProjectionRatio));
        travel.value = 0;
        crossed.value = false;
        if (completes) {
          const cap = Math.min(
            widthShared.value * TAB_SWIPE.maxDragRatio,
            TAB_SWIPE.maxDragCap,
          );
          translateX.value = withSpring(translateX.value < 0 ? -cap : cap, SETTLE);
          runOnJS(commitTabSwipe)(towardNext ? "next" : "previous");
        } else {
          translateX.value = withSpring(0, SETTLE);
        }
      })
      .onFinalize((_event, success) => {
        if (!success) {
          travel.value = 0;
          crossed.value = false;
          translateX.value = withSpring(0, SETTLE);
        }
      });
  }, [
    androidShared,
    baseX,
    commitTabSwipe,
    crossed,
    enabledShared,
    heightShared,
    rtlShared,
    tabIndexShared,
    thresholdTick,
    travel,
    translateX,
    widthShared,
    yieldShared,
  ]);

  const screenStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  /* Peek strips: progress is the worklet form of `tabSwipePeekProgress`.
     The left strip is revealed by a rightward drag, the right strip by a
     leftward drag, whichever neighbour that side holds (RTL swaps them). */
  const leftStripStyle = useAnimatedStyle(() => {
    const cap = Math.min(widthShared.value * TAB_SWIPE.maxDragRatio, TAB_SWIPE.maxDragCap) || 1;
    const progress = Math.min(1, Math.max(0, translateX.value) / cap);
    return {
      opacity: progress,
      transform: [{ translateX: (progress - 1) * 28 }],
    };
  });
  const rightStripStyle = useAnimatedStyle(() => {
    const cap = Math.min(widthShared.value * TAB_SWIPE.maxDragRatio, TAB_SWIPE.maxDragCap) || 1;
    const progress = Math.min(1, Math.max(0, -translateX.value) / cap);
    return {
      opacity: progress,
      transform: [{ translateX: (1 - progress) * 28 }],
    };
  });

  const current = tabFromPathname(pathname);
  const neighbours = adjacentTabs(current);
  const rtl = I18nManager.isRTL;
  const leftTab = rtl ? neighbours.next : neighbours.previous;
  const rightTab = rtl ? neighbours.previous : neighbours.next;
  /* Wide enough to stay under the scene edge through rubber-band overshoot. */
  const stripWidth = Math.max(72, tabSwipeMaxDrag(width)) + TAB_SWIPE.overshootCap + 28;

  return (
    <View style={[styles.root, { backgroundColor: COLORS.background }]}>
      {leftTab ? (
        <Animated.View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.strip,
            styles.stripLeft,
            { width: stripWidth, backgroundColor: COLORS.background, borderRightColor: COLORS.border },
            leftStripStyle,
          ]}
        >
          <LinearGradient
            colors={[GRADIENT_COLORS[0], GRADIENT_COLORS[1]]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[StyleSheet.absoluteFill, styles.stripWash]}
          />
          <Text style={[styles.stripChevron, { color: COLORS.purple }]}>{rtl ? "›" : "‹"}</Text>
          <Text style={[styles.stripLabel, { color: COLORS.text }]} numberOfLines={1}>
            {TAB_SWIPE_LABELS[leftTab]}
          </Text>
        </Animated.View>
      ) : null}
      {rightTab ? (
        <Animated.View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.strip,
            styles.stripRight,
            { width: stripWidth, backgroundColor: COLORS.background, borderLeftColor: COLORS.border },
            rightStripStyle,
          ]}
        >
          <LinearGradient
            colors={[GRADIENT_COLORS[0], GRADIENT_COLORS[1]]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[StyleSheet.absoluteFill, styles.stripWash]}
          />
          <Text style={[styles.stripChevron, { color: COLORS.purple }]}>{rtl ? "‹" : "›"}</Text>
          <Text style={[styles.stripLabel, { color: COLORS.text }]} numberOfLines={1}>
            {TAB_SWIPE_LABELS[rightTab]}
          </Text>
        </Animated.View>
      ) : null}
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.root, screenStyle]} collapsable={false}>
          {children}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  strip: {
    position: "absolute",
    top: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    overflow: "hidden",
  },
  stripLeft: { left: 0, borderRightWidth: StyleSheet.hairlineWidth },
  stripRight: { right: 0, borderLeftWidth: StyleSheet.hairlineWidth },
  stripWash: { opacity: 0.14 },
  stripChevron: { fontSize: 28, fontWeight: "300", lineHeight: 32 },
  stripLabel: { fontSize: 13, fontWeight: "700" },
});
