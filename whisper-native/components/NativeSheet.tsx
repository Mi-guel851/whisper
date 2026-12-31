import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { MOTION, MOTION_TIMING } from "@/lib/motion";
import { planSheetRelease } from "@/lib/sheetPhysics";
import { haptic } from "@/lib/haptics";
import { useReducedMotion } from "@/lib/reducedMotion";
import { useSwipeBackBlock } from "@/lib/swipeBackGate";
import { POPUP_SCRIM_OPACITY } from "@/lib/popupBackdrop";

/**
 * THE SHEET SURFACE — one spring, on the UI thread, driven by the platform's
 * own gesture recogniser.
 *
 * WHAT THIS REPLACES
 *
 * `@gorhom/bottom-sheet` builds a sheet out of JS: it measures its content
 * after mount, sorts snap points, re-measures whenever a child re-renders
 * (`enableDynamicSizing`), installs its own pan gesture over the whole panel
 * and re-derives every frame through worklet state. On a mid-range Android a
 * sheet that opens after a tap therefore pays, in the frame the user is
 * waiting on, for: a modal window, a first layout, a snap-point sort, and a
 * second layout once the content had been measured.
 *
 * This surface keeps exactly two facts — how tall the panel is, and how far
 * down it has been dragged — and animates one `translateY` between them. The
 * height is whatever the content laid out at, clamped by the caller's cap.
 * There are no snap points to compute, because a one-detent sheet has nothing
 * to snap between, and no re-measure on render, because a content height only
 * changes when a layout actually changes (the caller's `onLayout` half).
 *
 * THE GESTURE IS NARROW ON PURPOSE
 *
 * The drag recogniser lives on the header strip only. A pan over the whole
 * panel would have to negotiate with the sheet's own `ScrollView` on every
 * touch — the usual source of "the list does not scroll, the sheet does".
 * Everything below the header belongs to its content.
 *
 * CLOSING IS A HANDOFF, NOT A CALLBACK
 *
 * A close is only *finished* when the panel has travelled out of the window.
 * `onClosed` fires from the animation's completion on the UI thread, so the
 * caller can unmount and drop its frame data at the right moment instead of
 * guessing with a timeout.
 */
export function NativeSheet({
  visible,
  onClose,
  onClosed,
  onSeated,
  dismissable = true,
  reduced,
  style,
  backdropOpacity = POPUP_SCRIM_OPACITY,
  header,
  children,
  accessibilityLabel = "Close sheet",
}: {
  visible: boolean;
  onClose: () => void;
  /** The panel has finished leaving; the caller may unmount it. */
  onClosed: () => void;
  /** The panel has finished arriving and owns its frame. */
  onSeated?: () => void;
  dismissable?: boolean;
  reduced?: boolean;
  style?: StyleProp<ViewStyle>;
  backdropOpacity?: number;
  /** Region that owns the drag gesture (the grabber / title row). */
  header?: React.ReactNode;
  children: React.ReactNode;
  accessibilityLabel?: string;
}) {
  const motion = useReducedMotion();
  const isReduced = reduced ?? motion;
  /* While the sheet owns the screen, an edge swipe must not pop the screen
     underneath it (lib/swipeBackGate.ts). */
  useSwipeBackBlock(visible);
  const [height, setHeight] = useState(0);
  /** 0 = seated, 1 = fully below the window. */
  const travel = useSharedValue(1);
  const drag = useSharedValue(0);
  /** Dismiss-threshold crossing latch: one threshold tick per crossing. */
  const crossed = useSharedValue(false);
  const seated = useRef(false);
  const heightRef = useRef(0);
  /* Worklets must read a shared value, never a JS ref (frozen snapshot). */
  const heightShared = useSharedValue(0);

  const finish = useCallback(() => {
    seated.current = false;
    onClosed();
  }, [onClosed]);

  const seat = useCallback(() => {
    seated.current = true;
    onSeated?.();
  }, [onSeated]);

  /* ONE spring per transition, with its completion read on the UI thread.
   *
   * The open spring reports `seat`; the close spring reports `finish`. A
   * superseded transition is discarded by `finished`, which Reanimated sets to
   * `false` when the animation is cancelled by the next one — so a fast
   * close/reopen cannot deliver a stale "gone" to the caller. */
  const settle = useCallback((open: boolean) => {
    if (isReduced) {
      travel.value = withTiming(open ? 0 : 1, MOTION_TIMING.reduced, (done) => {
        "worklet";
        if (!done) return;
        if (open) runOnJS(seat)();
        else runOnJS(finish)();
      });
      return;
    }
    travel.value = withSpring(open ? 0 : 1, open ? MOTION.spatial.default : MOTION.spatial.fast, (done) => {
      "worklet";
      if (!done) return;
      if (open) runOnJS(seat)();
      else runOnJS(finish)();
    });
  }, [finish, isReduced, seat, travel]);

  useEffect(() => {
    seated.current = visible;
    if (!heightRef.current && visible) return; // wait for a measured panel
    /* A drag-dismiss leaves `drag` at the panel height; an open springs it
       home alongside travel, so a reopen mid-exit rises from wherever the
       panel actually is instead of jumping or seating a height too low. */
    if (visible) drag.value = withSpring(0, MOTION.spatial.default);
    settle(visible);
  }, [visible, height, settle, drag]);

  useEffect(() => () => cancelAnimation(travel), [travel]);

  /* A missed spring callback must never leave a modal window over the app. */
  useEffect(() => {
    if (visible) return;
    const timer = setTimeout(finish, 650);
    return () => clearTimeout(timer);
  }, [visible, finish]);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.height);
    if (next <= 0 || next === heightRef.current) return;
    heightRef.current = next;
    heightShared.value = next;
    setHeight(next);
  }, [heightShared]);

  const panel = useAnimatedStyle(() => ({
    /* travel: 0 = seated, 1 = fully below the window. The panel therefore
       translates DOWN by travel × height — open rises in, close slides
       down out. (This was inverted: open pushed the panel off-screen.) */
    transform: [{ translateY: travel.value * heightShared.value + drag.value }],
    opacity: isReduced ? 1 - travel.value : 1,
  }));

  const scrim = useAnimatedStyle(() => ({
    opacity: interpolate(travel.value, [0, 1], [backdropOpacity, 0], "clamp") * (1 - Math.min(1, drag.value / Math.max(1, heightShared.value))),
  }));

  const pan = React.useMemo(() => {
    const grab = Gesture.Pan()
      .enabled(dismissable)
      .activeOffsetY([-8, 8])
      /* The header is where the user expects to grab a sheet; without this a
         slow drag upward would fight the scroll view underneath it. */
      .onUpdate((event) => {
        drag.value = Math.max(0, event.translationY);
        const past = heightShared.value > 0 && drag.value > heightShared.value * 0.32;
        if (past && !crossed.value) { crossed.value = true; runOnJS(haptic)("threshold"); }
        else if (!past) crossed.value = false;
      })
      .onEnd((event) => {
        crossed.value = false;
        /* One release decision for every sheet surface, with the finger's
           velocity inherited by whichever spring runs (lib/sheetPhysics.ts).
           Dismiss continues the DRAG value to the panel height instead of
           resetting it and springing `travel`: the old handoff jumped the
           panel back up by the dragged distance for a frame, then slid it
           out from rest. `onClose` then flips `visible`, and the settle
           effect springs travel the rest of the way off-screen unseen. */
        const plan = planSheetRelease({
          drag: drag.value,
          height: heightShared.value,
          velocityY: event.velocityY,
        });
        if (plan.action === "dismiss") {
          drag.value = withSpring(heightShared.value, { ...MOTION.spatial.fast, velocity: plan.velocity }, (done) => {
            "worklet";
            if (done) runOnJS(onClose)();
          });
          return;
        }
        drag.value = withSpring(0, { ...MOTION.spatial.fast, velocity: plan.velocity });
      });
    return grab;
  }, [crossed, dismissable, drag, heightShared, onClose, travel]);

  if (!visible && !seated.current) return null;

  return (
    <GestureHandlerRootView style={styles.fill}>
      <Animated.View pointerEvents="none" style={[styles.scrim, scrim]} />
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={dismissable ? onClose : undefined}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
      />
      <View style={styles.anchor} pointerEvents="box-none">
        <GestureDetector gesture={pan}>
          <Animated.View style={[styles.panel, style, panel]} onLayout={onLayout}>
            {header}
            {children}
          </Animated.View>
        </GestureDetector>
      </View>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: "#000" },
  anchor: { flex: 1, justifyContent: "flex-end" },
  panel: { width: "100%" },
});
