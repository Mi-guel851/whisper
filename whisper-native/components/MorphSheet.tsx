import React, { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import Animated, { cancelAnimation, runOnJS, runOnUI, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { pressedOrigin, type MotionRect } from "@/lib/motionOrigin";
import { useReducedMotion } from "@/lib/reducedMotion";
import { SPRINGS, MOTION_OPACITY_MS, MOTION_DISTANCE } from "@/lib/springs";
import { useSwipeBackBlock } from "@/lib/swipeBackGate";
/** A measured FLIP surface: only the card morphs, never its backdrop or hit area.
 * Measurement happens once at open; every animation frame stays on the UI thread.
 * No stale trigger guess after navigation or a programmatic presentation. */
export function MorphSheet({ visible, originRef, children, style, onExitComplete, fill = false, radius = 20 }: {
 visible: boolean; originRef?: RefObject<View | null>; children: React.ReactNode;
 style?: StyleProp<ViewStyle>; onExitComplete?: () => void; fill?: boolean; radius?: number;
}) {
 const host = useRef<View>(null);
 const progress = useSharedValue(0);
 const leaving = useSharedValue(0);
 const source = useSharedValue<MotionRect | null>(null);
 const target = useSharedValue({ x: 0, y: 0, width: 1, height: 1 });
 const reduced = useReducedMotion();
 /* While the sheet owns the screen, an edge swipe must not pop the screen
    underneath it (lib/swipeBackGate.ts). */
 useSwipeBackBlock(visible);
 const [seated, setSeated] = useState(false);
 const shown = useRef(visible); shown.current = visible;
 const generation = useRef(0);
 const needsOrigin = useRef(true);
 const exitCallback = useRef(onExitComplete); exitCallback.current = onExitComplete;
 const complete = useCallback((id: number) => { if (id === generation.current && !shown.current) { needsOrigin.current = true; exitCallback.current?.(); } }, []);
 const layout = useCallback((event: LayoutChangeEvent) => {
  /* A Modal can report a zero-sized window frame before its native window is
     ready. The layout event still knows the card's real size, so seat it
     immediately; the window measurement below only corrects the origin. This
     is what keeps a blurred backdrop from appearing with no panel on top. */
  const box = event?.nativeEvent?.layout;
  if (box && box.width > 0 && box.height > 0) {
   target.value = { x: 0, y: 0, width: box.width, height: box.height };
   setSeated(true);
  }
  host.current?.measureInWindow((x, y, width, height) => {
   if (width <= 0 || height <= 0) return;
   target.value = { x, y, width, height };
   setSeated(true);
  });
 }, [target]);
 useEffect(() => {
  leaving.value = visible ? 0 : 1;
  if (!seated) { if (!visible) complete(++generation.current); return; }
  const id = ++generation.current;
  if (visible && needsOrigin.current) {
   needsOrigin.current = false;
   if (originRef?.current) originRef.current.measureInWindow((x, y, width, height) => { source.value = { x, y, width, height, at: Date.now() }; });
   else runOnUI(() => { "worklet"; const rect = pressedOrigin.value; source.value = rect && Date.now() - rect.at < 1200 ? rect : null; })();
  }
  const done = (finished?: boolean) => { "worklet"; if (finished && !visible) runOnJS(complete)(id); };
  progress.value = reduced ? withTiming(visible ? 1 : 0, { duration: MOTION_OPACITY_MS }, done) : withSpring(visible ? 1 : 0, visible ? SPRINGS.popup : SPRINGS.sheet, done);
 }, [visible, seated, reduced, originRef, source, progress, complete, leaving]);
 useEffect(() => () => cancelAnimation(progress), [progress]);
 const movement = useAnimatedStyle(() => {
  const p = progress.value, s = source.value, t = target.value;
  const dx = s ? s.x + s.width / 2 - t.x - t.width / 2 : 0;
  const dy = s ? s.y + s.height / 2 - t.y - t.height / 2 : 0;
  return {
   opacity: Math.max(0, Math.min(1, reduced ? p : p / .35)),
   /* The web morph scales the panel; it never animates a pill radius, which
      made a rectangular card look like a circle on the way in and out. */
   borderRadius: radius,
   overflow: "hidden",
   /* Entry morphs from the pressed origin; EXIT always transitions down
      (premium sheet language) instead of shrinking back into the trigger. */
   transform: reduced ? [] : [{ translateX: leaving.value ? 0 : dx * (1 - p) }, { translateY: leaving.value ? (1 - p) * Math.max(96, t.height * 0.85) : dy * (1 - p) }, { scaleX: leaving.value ? 1 : (s ? s.width / t.width : MOTION_DISTANCE.modal) * (1 - p) + p }, { scaleY: leaving.value ? 1 : (s ? s.height / t.height : MOTION_DISTANCE.modal) * (1 - p) + p }],
  };
 });
 return <View ref={host} collapsable={false} onLayout={layout} style={style}><Animated.View style={[StyleSheet.absoluteFill, { pointerEvents: "none" }]} /><Animated.View style={[fill && { flex: 1 }, movement]} pointerEvents={visible ? "auto" : "none"} accessibilityElementsHidden={!visible} importantForAccessibility={visible ? "auto" : "no-hide-descendants"}>{children}</Animated.View></View>;
}
