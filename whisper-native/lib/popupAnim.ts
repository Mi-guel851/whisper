import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { SPRINGS, MOTION_DISTANCE } from "./springs";
import { useReducedMotion } from "./reducedMotion";
/** Retained, interruptible popup spring. No timeout owns its animation lifetime. */
export const POPUP_OPEN_MS = 120;
export const POPUP_CLOSE_MS = 120;
export function usePopupFade(visible: boolean, waitForMorph = false) {
 const progress = useSharedValue(0), reduced = useReducedMotion();
 const [mounted, setMounted] = useState(visible);
 const desired = useRef(visible); desired.current = visible;
 const generation = useRef(0);
 const finish = useCallback((ticket: number) => { if (ticket === generation.current && !desired.current) setMounted(false); }, []);
 useEffect(() => {
  const ticket = ++generation.current;
  if (visible) setMounted(true);
  const done = (finished?: boolean) => { "worklet"; if (finished && !visible && !waitForMorph) runOnJS(finish)(ticket); };
  progress.value = reduced ? withTiming(visible ? 1 : 0, { duration: 120 }, done) : withSpring(visible ? 1 : 0, SPRINGS.sheet, done);
  const app = AppState.addEventListener("change", state => { if (state !== "active" && !desired.current) finish(ticket); });
  return () => { app.remove(); };
 }, [visible, reduced, progress, finish, waitForMorph]);
 useEffect(() => () => cancelAnimation(progress), [progress]);
 const backdropStyle = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, progress.value)) }));
 const popStyle = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, progress.value)), transform: reduced ? [] : [{ scale: MOTION_DISTANCE.modal + progress.value * (1 - MOTION_DISTANCE.modal) }] }));
 const finishExit = useCallback(() => finish(generation.current), [finish]);
 return { mounted: visible || mounted, backdropStyle, popStyle, progress, finishExit };
}
