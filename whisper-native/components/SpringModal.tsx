import { retainPopupBackdrop } from "@/lib/popupBackdrop";
import { borderlessPopupStyle } from "@/lib/popupChrome";
import { PopupChromeProvider } from "@/lib/popupChrome";
import React, { createContext, useCallback, useContext, useMemo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, Modal, View, type ModalProps, StyleSheet, useWindowDimensions } from "react-native";
import Animated, { cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { SPRINGS, MOTION_DISTANCE, MOTION_OPACITY_MS } from "@/lib/springs";
import { useReducedMotion } from "@/lib/reducedMotion";
import { useSwipeBackBlock } from "@/lib/swipeBackGate";
const Presence = createContext<{ leaving: boolean; complete: () => void } | null>(null);
/** Place around conditional overlays: React keeps their existing subtree alive
 * until its native outro completes, without replaying effects or callbacks. */
export function MotionPresence({ children }: { children: React.ReactNode }) {
 const parent = useContext(Presence);
 const [retained, setRetained] = useState(children);
 const present = children !== null && children !== undefined && children !== false && !parent?.leaving;
 useEffect(() => { if (present) setRetained(children); }, [children, present]);
 const showing = useRef(present); showing.current = present;
 const complete = useCallback(() => { if (showing.current) return; setRetained(null); parent?.complete(); }, [parent?.complete]);
 /* Safety expiry: a retained child with no SpringModal inside it (e.g. a
    minimized call pill) has nobody to call complete(), so it would ghost on
    screen forever after its owner went away. Any outro that has not reported
    within 450ms is force-completed — a stuck overlay must never blank or
    cover the app. */
 useEffect(() => {
  if (present || retained === null || retained === undefined || retained === false) return;
  const timer = setTimeout(complete, 450);
  return () => clearTimeout(timer);
 }, [present, retained, complete]);
 const value = useMemo(() => ({ leaving: !present, complete }), [present, complete]);
 return <Presence.Provider value={value}>{present ? children : retained}</Presence.Provider>;
}
export const usePresentation = () => useContext(Presence);
export type SpringModalProps = ModalProps & { motion?: "center" | "page" | "banner" | "none"; backdrop?: boolean };
/** Native modal visibility is retained through spring completion, including
 * rapid close/reopen. Native callbacks and presentation flags pass through. */
export function SpringModal({ visible = true, children, motion: requestedMotion, backdrop = true, ...props }: SpringModalProps) {
 const motion = requestedMotion ?? (props.presentationStyle ? "page" : "center");
 const presence = useContext(Presence);
 const shown = visible && !presence?.leaving;
 /* A native modal owns the screen: hold the swipe-back gate while it is
    shown so an edge swipe cannot pop the screen beneath it. */
 useSwipeBackBlock(shown);
 const [retained, setRetained] = useState(shown);
 const progress = useSharedValue(shown ? 0 : 1);
 const reduced = useReducedMotion();
 const desired = useRef(shown); desired.current = shown;
 const everShown = useRef(shown);
 const ticket = useRef(0);
 const { height } = useWindowDimensions();
 const complete = useCallback((id: number) => {
  if (ticket.current !== id || desired.current) return;
  setRetained(false); presence?.complete();
 }, [presence?.complete]);
 /* Layout effect: the rewind to 0 must land before the newly visible native
    window paints, or the first frame flashes the card at full size. */
 useLayoutEffect(() => {
  const id = ++ticket.current;
  if (shown) setRetained(true);
  /* A modal mounted while closed starts at 1 so its native window is fully
     transparent, and its first effect settles that value toward 0. The first
     real presentation must therefore start from 0, or it can inherit a
     near-1 value and appear without its spring. Later opens keep the current
     value, so a reopen mid-exit stays interruptible. */
  if (shown && !everShown.current) { everShown.current = true; progress.value = 0; }
  const done = (finished?: boolean) => { "worklet"; if (finished && !shown) runOnJS(complete)(id); };
  /* Exits travel down on the faster sheet spring: the popup spring's long
     settle tail kept native windows (and their black frames) alive. */
  progress.value = reduced || motion === "none" ? withTiming(shown ? 1 : 0, { duration: motion === "none" ? 0 : MOTION_OPACITY_MS }, done) : withSpring(shown ? 1 : 0, shown ? (motion === "page" || motion === "banner" ? SPRINGS.gentle : SPRINGS.popup) : SPRINGS.sheet, done);
 }, [shown, reduced, motion, progress, complete]);
 /* Force-complete a retained exit whose animation callback never lands. */
 useEffect(() => {
  if (shown || !retained) return;
  const id = ticket.current;
  const timer = setTimeout(() => complete(id), 600);
  return () => clearTimeout(timer);
 }, [shown, retained, complete]);
 useEffect(() => () => cancelAnimation(progress), [progress]);
 useEffect(() => {
  if (shown || !retained) return;
  const settle = (state: string | null) => { if (state && state !== "active") complete(ticket.current); };
  settle(AppState.currentState);
  const listener = AppState.addEventListener("change", settle);
  return () => listener.remove();
 }, [shown, retained, complete]);
 const style = useAnimatedStyle(() => ({
  opacity: Math.max(0, Math.min(1, progress.value)),
  /* Every popup exits by transitioning DOWN (premium sheet language):
     centre dialogs rise in and slide down out instead of shrinking away. */
  transform: reduced || motion === "none" ? [] : motion === "banner" && shown ? [{ translateY: -height * (1 - progress.value) }] : motion === "page" ? [{ translateY: height * (1 - progress.value) }] : [{ translateY: (1 - progress.value) * (shown ? 28 : Math.max(72, height * 0.45)) }, { scale: MOTION_DISTANCE.modal + (1 - MOTION_DISTANCE.modal) * progress.value }],
 }));
 /* EVERY DIALOG GETS THE SUBTLE BLUR.
    This is the shared primitive under every popup in the app, and it used to
    present a dimming film over a sharp page — which is why "all the pop-ups"
    read as the white dusty wash instead of frosted glass. The lease is taken
    here rather than in each caller so a new dialog cannot be added without it;
    `PopupBackdropHost` (in the root layout) turns the outstanding lease into a
    real blur of the page behind this Modal. A caller that already retains its
    own backdrop is unaffected: the leases are counted, not boolean. */
 // Hold the backdrop through the slide-down exit (the host fades it out in
 // sync); the force-complete timers above bound how long a lease can linger.
 usePopupBackdropLease((shown || retained) && backdrop);
 if (!shown && !retained) return null;
 return <Modal {...props} transparent statusBarTranslucent={props.statusBarTranslucent ?? true} presentationStyle={props.presentationStyle === "fullScreen" ? "overFullScreen" : props.presentationStyle} visible animationType="none"><PopupChromeProvider><Animated.View style={borderlessPopupStyle([styles.fill, style])} pointerEvents={shown ? "auto" : "none"} accessibilityElementsHidden={!shown} importantForAccessibility={shown ? "auto" : "no-hide-descendants"}>{children}</Animated.View></PopupChromeProvider></Modal>;
}
/** Keeps a backdrop lease for exactly as long as the dialog is presented. */
function usePopupBackdropLease(shown: boolean) {
 useEffect(() => (shown ? retainPopupBackdrop() : undefined), [shown]);
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
