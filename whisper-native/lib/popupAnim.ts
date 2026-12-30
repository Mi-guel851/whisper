import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { SPRINGS, MOTION_DISTANCE, MOTION_OPACITY_MS } from "./springs";
import { useReducedMotion } from "./reducedMotion";
/** Retained, interruptible popup spring. No timeout owns its animation lifetime. */
export const POPUP_OPEN_MS = 120;
export const POPUP_CLOSE_MS = 120;
export function usePopupFade(visible: boolean, waitForMorph = false, onExitComplete?: () => void) {
 const progress = useSharedValue(0), reduced = useReducedMotion();
 const [mounted, setMounted] = useState(visible);
 const desired = useRef(visible); desired.current = visible;
 const generation = useRef(0), completed = useRef(-1), presented = useRef(visible);
 const exitCallback = useRef(onExitComplete); exitCallback.current = onExitComplete;
 const finish = useCallback((ticket: number) => { if (ticket === generation.current && !desired.current && completed.current !== ticket) { completed.current = ticket; setMounted(false); if (presented.current) { presented.current = false; exitCallback.current?.(); } } }, []);
 useEffect(() => {
  const ticket = ++generation.current;
  if (visible) { presented.current = true; setMounted(true); }
  const done = (finished?: boolean) => { "worklet"; if (finished && !visible && !waitForMorph) runOnJS(finish)(ticket); };
  progress.value = reduced ? withTiming(visible ? 1 : 0, { duration: MOTION_OPACITY_MS }, done) : withSpring(visible ? 1 : 0, visible ? SPRINGS.popup : SPRINGS.sheet, done);
  const app = AppState.addEventListener("change", state => { if (state !== "active" && !desired.current) finish(ticket); });
  const guard = visible ? null : setTimeout(() => finish(ticket), 650);
  return () => { app.remove(); if (guard) clearTimeout(guard); };
 }, [visible, reduced, progress, finish, waitForMorph]);
 useEffect(() => () => cancelAnimation(progress), [progress]);
 const backdropStyle = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, progress.value)) }));
 /* Rise in, transition DOWN out — same exit language as every sheet. */
 const popStyle = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, progress.value)), transform: reduced ? [] : [{ translateY: (1 - progress.value) * 56 }, { scale: MOTION_DISTANCE.modal + progress.value * (1 - MOTION_DISTANCE.modal) }] }));
 const finishExit = useCallback(() => finish(generation.current), [finish]);
 return { mounted: visible || mounted, backdropStyle, popStyle, progress, finishExit };
}
