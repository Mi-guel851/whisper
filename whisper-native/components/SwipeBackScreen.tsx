import { LinearGradient } from "expo-linear-gradient";
import { router, usePathname } from "expo-router";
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

import { useReducedMotion } from "@/lib/reducedMotion";
import { MOTION } from "@/lib/motion";
import { claimSwipeBack, isSwipeBackRoute, SWIPE_BACK } from "@/lib/swipeBack";
import { clampSheetVelocity } from "@/lib/sheetPhysics";
import { getSwipeBackBlockedSnapshot, subscribeSwipeBackBlocked } from "@/lib/swipeBackGate";

/**
 * WHISPER NATIVE — Android interactive swipe-back.
 *
 * HOW THE GESTURE WORKS (see lib/swipeBack.ts for the full rationale)
 *
 * The classic native stack gives Android no finger-following pop, so this
 * wrapper — mounted by the root navigator's `screenLayout` around every
 * eligible pushed screen — provides it in JS:
 *
 *   - A full-screen GestureHandler pan watches touch-downs. A touch that
 *     starts outside the left edge strip (28dp, mirrored in RTL), while an
 *     overlay holds the swipe-back gate, while reduced motion is on, or
 *     when there is no screen to go back to, FAILS the pan immediately —
 *     before activation — so vertical scrolls, horizontal carousels/rails,
 *     the feed drawer, bubble reactions and every other component keep
 *     their touches exactly as before.
 *   - A touch inside the strip that then dominates vertically also fails
 *     (failOffsetY): scrolling from the edge still scrolls.
 *   - A rightward (back-direction) drag inside the strip activates and the
 *     current screen follows the finger 1:1 on the UI thread, rubber-
 *     banding past one width. The previous screen is revealed underneath
 *     (Expo Router's stack fork keeps covered screens' native views
 *     attached with their JS frozen, and Android uses a transparent stack
 *     content background — see app/_layout.tsx) with its scroll position
 *     and state intact; nothing remounts and nothing re-fetches.
 *   - Release past the distance/velocity thresholds (lib/swipeBack.ts)
 *     springs the screen out and pops via the shared back lock, so the
 *     system back echo can never pop a second screen. Release short of
 *     them springs smoothly home. An interrupted gesture (second finger,
 *     incoming call, system cancel) settles home via onFinalize.
 *
 * iOS does not use this component at all: the native interactive pop is
 * already finger-following there, and double-driving it would fight UIKit.
 * Ineligible routes (tabs, auth, calls, composer, …) and reduced-motion
 * renders return children untouched — no extra view in the tree.
 */

const SETTLE = MOTION.spatial.default;

export function SwipeBackScreen({ children, routeName }: { children: React.ReactNode; routeName?: string }) {
  const onAndroid = Platform.OS === "android";
  const eligible = isSwipeBackRoute(routeName);
  const reduced = useReducedMotion();
  const blocked = useSyncExternalStore(
    subscribeSwipeBackBlocked,
    getSwipeBackBlockedSnapshot,
    getSwipeBackBlockedSnapshot,
  );
  const pathname = usePathname();
  const { width } = useWindowDimensions();

  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const translateX = useSharedValue(0);
  const baseX = useSharedValue(0);
  const widthShared = useSharedValue(width);
  const enabledShared = useSharedValue(false);
  const dirShared = useSharedValue(I18nManager.isRTL ? -1 : 1);

  useEffect(() => {
    widthShared.value = width;
  }, [width, widthShared]);

  /* The worklet-side enable flag: route eligibility is fixed per screen,
   * but the gate (open sheet), reduced motion and "is there a screen
   * behind this one" change at runtime. Recomputed on every navigation
   * and gate flip; read at touch-down, before the pan can activate. */
  useEffect(() => {
    dirShared.value = I18nManager.isRTL ? -1 : 1;
    let canGoBack = false;
    try {
      const candidate = router as unknown as { canGoBack?: () => boolean };
      canGoBack = typeof candidate.canGoBack === "function" ? candidate.canGoBack() : false;
    } catch {
      canGoBack = false;
    }
    enabledShared.value = onAndroid && eligible && !reduced && !blocked && canGoBack;
  }, [blocked, dirShared, eligible, onAndroid, pathname, reduced]);

  useEffect(() => {
    return () => cancelAnimation(translateX);
  }, [translateX]);

  /* Completion runs on the RN side, exactly once per physical back: the
   * shared lock (lib/swipeBack.ts) coalesces this pop with any system back
   * echo. If the pop is somehow prevented and this screen is still the
   * current route 450ms later, settle home instead of stranding the
   * screen translated off-window. */
  const completeNavigation = useCallback(() => {
    if (!mountedRef.current || !claimSwipeBack()) return;
    const before = pathnameRef.current;
    try {
      router.back();
    } catch {
      return;
    }
    setTimeout(() => {
      if (mountedRef.current && pathnameRef.current === before) {
        translateX.value = withSpring(0, SETTLE);
      }
    }, 450);
  }, [translateX]);

  const pan = useMemo(() => {
    const backDirection = I18nManager.isRTL ? -1 : 1;
    return Gesture.Pan()
      .activeOffsetX(
        backDirection > 0
          ? [SWIPE_BACK.activationOffset, Number.MAX_SAFE_INTEGER]
          : [-Number.MAX_SAFE_INTEGER, -SWIPE_BACK.activationOffset],
      )
      .failOffsetY([-SWIPE_BACK.failOffsetY, SWIPE_BACK.failOffsetY])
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
        const inEdge =
          dirShared.value > 0
            ? touch.absoluteX <= SWIPE_BACK.edgeWidth
            : touch.absoluteX >= widthShared.value - SWIPE_BACK.edgeWidth;
        if (!inEdge) stateManager.fail();
      })
      .onStart(() => {
        cancelAnimation(translateX);
        baseX.value = translateX.value;
      })
      .onUpdate((event) => {
        /* Shared values are read inline, never assigned to locals: the
           repo invariant (tests/native-migration-invariants.test.mjs)
           flags top-level `.value` reads, and these callbacks are
           worklets even though its tracker only knows useAnimatedStyle. */
        const raw = Math.max(0, baseX.value * dirShared.value + dirShared.value * event.translationX);
        const travel =
          raw <= widthShared.value
            ? raw
            : Math.min(
                widthShared.value + SWIPE_BACK.overshootCap,
                widthShared.value + (raw - widthShared.value) * SWIPE_BACK.rubberBand,
              );
        translateX.value = dirShared.value * travel;
      })
      .onEnd((event) => {
        const distance = Math.abs(translateX.value);
        const velocity = dirShared.value * event.velocityX;
        const completes =
          widthShared.value > 0 &&
          distance >= widthShared.value * SWIPE_BACK.completeDistanceRatio;
        const flickCompletes =
          !completes &&
          widthShared.value > 0 &&
          distance >= SWIPE_BACK.minFlickDistance &&
          distance + Math.max(0, velocity) * SWIPE_BACK.projectionTime >=
            widthShared.value * SWIPE_BACK.completeProjectionRatio;
        /* Velocity inheritance (Phase B): the release throw seeds the
           settle/pop spring in screen coordinates, clamped like every
           sheet surface. */
        const inherited = clampSheetVelocity(event.velocityX);
        if (completes || flickCompletes) {
          translateX.value = withSpring(dirShared.value * widthShared.value, { ...SETTLE, velocity: inherited });
          runOnJS(completeNavigation)();
        } else {
          translateX.value = withSpring(0, { ...SETTLE, velocity: inherited });
        }
      })
      .onFinalize((_event, success) => {
        /* Interrupted (second finger, call, system cancel): the finger is
         * gone but onEnd never ran — settle home rather than stranding
         * the screen mid-drag. A completed gesture finalizes with
         * success=true and is left to its pop handoff. */
        if (!success) translateX.value = withSpring(0, SETTLE);
      });
  }, [baseX, completeNavigation, dirShared, enabledShared, translateX, widthShared]);

  const screenStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const shadowStyle = useAnimatedStyle(() => {
    const screenWidth = widthShared.value || 1;
    const progress = Math.min(1, Math.abs(translateX.value) / screenWidth);
    return { opacity: progress * 0.6 };
  });

  if (!onAndroid || !eligible || reduced) return <>{children}</>;

  const rtl = I18nManager.isRTL;
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[styles.root, screenStyle]} collapsable={false}>
        {children}
        <Animated.View pointerEvents="none" style={[styles.edgeShadow, rtl ? styles.edgeShadowRtl : styles.edgeShadowLtr, shadowStyle]}>
          <LinearGradient
            colors={["rgba(0,0,0,0.28)", "rgba(0,0,0,0)"]}
            start={{ x: rtl ? 1 : 0, y: 0 }}
            end={{ x: rtl ? 0 : 1, y: 0 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  edgeShadow: { position: "absolute", top: 0, bottom: 0, width: 36 },
  edgeShadowLtr: { left: 0 },
  edgeShadowRtl: { right: 0 },
});
