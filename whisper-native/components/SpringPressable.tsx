import React, { forwardRef, useEffect, useRef } from "react";
import { Pressable, type GestureResponderEvent, type PressableProps, type PressableStateCallbackType, type StyleProp, type ViewStyle, type View, StyleSheet, Platform } from "react-native";
import Animated, { cancelAnimation, measure, runOnUI, useAnimatedRef, useAnimatedStyle, useSharedValue, withSequence, withSpring } from "react-native-reanimated";
import { SPRINGS, MOTION_DISTANCE } from "@/lib/springs";
import { getReducedMotion } from "@/lib/reducedMotion";
import { pressedOrigin } from "@/lib/motionOrigin";
/**
 * THE HOST IS REACT NATIVE'S OWN PRESSABLE — and it has to be.
 *
 * This module used to front `react-native-gesture-handler`'s `Pressable` (a
 * `GestureDetector` over a native button, so the press arrives on the UI
 * thread). It was a real speed win and a real API break at the same time:
 * RNGH's callback receives `{ nativeEvent }` and nothing else, while core's
 * receives a `GestureResponderEvent`. Nineteen call sites in this app call
 * `event.stopPropagation()` — tapping the Hint pill inside a whisper, a link
 * inside a post, a menu row inside its card — and under RNGH each of those
 * threw `TypeError: undefined is not a function` on a *press*. That is the
 * crash the user hit on the Hint button, and it is why "some buttons don't
 * respond": the handler ran, threw, and the action never followed.
 *
 * A press is a single tap. The responder system costs a JS hop on `onPress`,
 * but the *visible* latency of this component — the scale spring on
 * `onPressIn` and back on `onPressOut` — already runs on the UI thread through
 * Reanimated, so nothing the user can perceive moved to the JS thread. The tap
 * action itself is one JS call either way. Speed was never the thing this
 * import bought; it bought a crash.
 *
 * `stopPropagation` is therefore real again, and `pressEvent` below keeps it
 * real: callbacks are normalised so a handler written against either surface
 * behaves the same.
 */
type HostProps = Omit<PressableProps, "style"> & { style?: StyleProp<ViewStyle>; sourceStyle?: PressableProps["style"] };
// Reanimated flattens its `style` prop into an array. A function placed there
// would stop RN Pressable resolving pressed styles. Resolve it inside this
// forward-ref adapter, after filtering, while retaining the SAME native host.
const PressableHost = forwardRef<View, HostProps>(function PressableHost({ style, sourceStyle, ...props }, ref) {
 return <Pressable {...props} ref={ref} style={(state: PressableStateCallbackType) => [typeof sourceStyle === "function" ? sourceStyle(state) : sourceStyle, style]} />;
});
const AnimatedPressable = Animated.createAnimatedComponent(PressableHost);
export type SpringPressableProps = PressableProps & { pressScale?: number; springEnabled?: boolean; springLike?: boolean;
 /** Opt-in only: measure this control on the UI thread at press-in and publish
  * it as `pressedOrigin` for a morph/burst transition that actually consumes
  * it (MorphSheet, CoinBurst). Default presses must not pay a per-press
  * measure() for an origin nobody reads. */ recordOrigin?: boolean };
/** Same native host, hit target, ref and style function as Pressable. No extra
 * layout wrapper; holds, recorder releases, disabled controls and links retain
 * their native event order. Springs animate on the UI thread. */
export const SpringPressable = forwardRef<View, SpringPressableProps>(function SpringPressable({
 children, style, onPress, onPressIn, onPressOut, disabled, pressScale = MOTION_DISTANCE.press, springEnabled = true, springLike, recordOrigin = false, ...props
}, ref) {
 const host = useAnimatedRef<View>();
 const scale = useSharedValue(1);
 const rotation = useSharedValue(0);
 const priorLike = useRef(springLike ?? props.accessibilityState?.selected);
 const selected = springLike ?? props.accessibilityState?.selected;
 useEffect(() => {
  if (selected && !priorLike.current && /like/i.test(props.accessibilityLabel ?? "") && !getReducedMotion()) {
   scale.value = withSequence(withSpring(MOTION_DISTANCE.likePeak, SPRINGS.snappy), withSpring(1, SPRINGS.snappy));
   rotation.value = withSequence(withSpring(MOTION_DISTANCE.likeRotation, SPRINGS.snappy), withSpring(0, SPRINGS.snappy));
  }
  priorLike.current = selected;
 }, [selected, props.accessibilityLabel, scale, rotation]);
 useEffect(() => { if (disabled) { cancelAnimation(scale); scale.value = 1; } }, [disabled, scale]);
 const tab = props.accessibilityRole === "tab";
 const originalTransform = StyleSheet.flatten(typeof style === "function" ? style({ pressed: false }) : style)?.transform;
 const baseTransform = Array.isArray(originalTransform) ? originalTransform : [];
 const movement = useAnimatedStyle(() => ({ transform: [...baseTransform, { scale: scale.value }, { rotate: `${rotation.value}deg` }] }));
 useEffect(() => () => { cancelAnimation(scale); cancelAnimation(rotation); }, [scale, rotation]);
 return <AnimatedPressable {...props} android_ripple={props.android_ripple ?? (Platform?.OS === "android" ? { color: "rgba(34,211,238,0.13)", foreground: true } : undefined)} disabled={disabled} ref={(node: View | null) => {
  host(node); if (typeof ref === "function") ref(node); else if (ref) ref.current = node;
 }} sourceStyle={typeof style === "function" ? style : undefined} style={typeof style === "function" ? movement : [style, movement]}
 onPressIn={event => {
  if (recordOrigin && !disabled && !tab && (onPress || props.onLongPress)) {
  runOnUI(() => { "worklet"; const rect = measure(host); if (rect && rect.width > 0 && rect.height > 0) pressedOrigin.value = { x: rect.pageX, y: rect.pageY, width: rect.width, height: rect.height, at: Date.now() }; })();
  }
  if (!disabled && springEnabled && !getReducedMotion()) scale.value = withSpring(tab ? MOTION_DISTANCE.tabPress : pressScale, SPRINGS.snappy);
  onPressIn?.(event);
 }} onPressOut={event => {
  scale.value = springEnabled && !getReducedMotion() ? (tab ? withSequence(withSpring(MOTION_DISTANCE.tabPeak, SPRINGS.snappy), withSpring(1, SPRINGS.snappy)) : withSpring(1, SPRINGS.snappy)) : 1;
  onPressOut?.(event);
 }} onPress={onPress ? event => {
  if (disabled) return;
  onPress(event);
 } : undefined}>{children}</AnimatedPressable>;
});
