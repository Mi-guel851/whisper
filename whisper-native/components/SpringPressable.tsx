import React, { forwardRef, useEffect, useRef } from "react";
import { Pressable, type GestureResponderEvent, type PressableProps, type PressableStateCallbackType, type StyleProp, type ViewStyle, type View, StyleSheet, Platform } from "react-native";
import Animated, { cancelAnimation, interpolateColor, measure, runOnUI, useAnimatedRef, useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from "react-native-reanimated";
import { MOTION, MOTION_DISTANCE, MOTION_TIMING } from "@/lib/motion";
import type { HapticIntent } from "@/lib/haptics";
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
 /** Opt-in typed haptic (lib/haptics.ts), fired on press — or on long-press
  * when there is no press handler. Default off: most call sites already
  * fire their own intent, and a second tick would double the feedback. */
 haptic?: HapticIntent;
 /** Opt-in only: measure this control on the UI thread at press-in and publish
  * it as `pressedOrigin` for a morph/burst transition that actually consumes
  * it (MorphSheet, CoinBurst). Default presses must not pay a per-press
  * measure() for an origin nobody reads. */ recordOrigin?: boolean };
/** Same native host, hit target, ref and style function as Pressable. No extra
 * layout wrapper; holds, recorder releases, disabled controls and links retain
 * their native event order. Springs animate on the UI thread.
 *
 * PRESS FEEDBACK IS PLATFORM-SPLIT, NEVER DOUBLED (Phase A finesse):
 * Android gets the Material ripple (foreground, bounded, neutral white so
 * it reads identically on the coloured and mono dark themes) plus the
 * spatial press spring; iOS gets the spring plus a state-layer wash.
 * The wash only paints when the caller gave no background of its own —
 * an animated backgroundColor would otherwise override theirs — and a
 * filled, rounded control clips its ripple to its radius. Disabled
 * controls get neither ripple nor wash nor spring. */
export const SpringPressable = forwardRef<View, SpringPressableProps>(function SpringPressable({
 children, style, onPress, onPressIn, onPressOut, disabled, pressScale = MOTION_DISTANCE.press, springEnabled = true, springLike, recordOrigin = false, haptic: hapticIntent, ...props
}, ref) {
 const host = useAnimatedRef<View>();
 const scale = useSharedValue(1);
 const rotation = useSharedValue(0);
 const pressedLayer = useSharedValue(0);
 const priorLike = useRef(springLike ?? props.accessibilityState?.selected);
 const selected = springLike ?? props.accessibilityState?.selected;
 useEffect(() => {
  if (selected && !priorLike.current && /like/i.test(props.accessibilityLabel ?? "") && !getReducedMotion()) {
   scale.value = withSequence(withSpring(MOTION_DISTANCE.likePeak, MOTION.spatial.fast), withSpring(1, MOTION.spatial.fast));
   rotation.value = withSequence(withSpring(MOTION_DISTANCE.likeRotation, MOTION.spatial.fast), withSpring(0, MOTION.spatial.fast));
  }
  priorLike.current = selected;
 }, [selected, props.accessibilityLabel, scale, rotation]);
 useEffect(() => { if (disabled) { cancelAnimation(scale); scale.value = 1; cancelAnimation(pressedLayer); pressedLayer.value = 0; } }, [disabled, scale, pressedLayer]);
 const tab = props.accessibilityRole === "tab";
 const flatStyle = StyleSheet.flatten(typeof style === "function" ? style({ pressed: false }) : style);
 const originalTransform = flatStyle?.transform;
 const baseTransform = Array.isArray(originalTransform) ? originalTransform : [];
 /* iOS state layer only where it cannot override a caller background or a
    pressed-style function; Android's ripple is that platform's layer. */
 const stateLayer = Platform?.OS !== "android" && typeof style !== "function" && !flatStyle?.backgroundColor;
 const clipRipple = flatStyle?.borderRadius != null && flatStyle?.overflow == null && flatStyle?.backgroundColor != null;
 const movement = useAnimatedStyle(() => ({
  ...(clipRipple ? { overflow: "hidden" as const } : null),
  ...(stateLayer ? { backgroundColor: interpolateColor(pressedLayer.value, [0, 1], ["rgba(255,255,255,0)", "rgba(255,255,255,0.08)"]) } : null),
  transform: [...baseTransform, { scale: scale.value }, { rotate: `${rotation.value}deg` }],
 }));
 useEffect(() => () => { cancelAnimation(scale); cancelAnimation(rotation); cancelAnimation(pressedLayer); }, [scale, rotation, pressedLayer]);
 const fireHaptic = () => {
  if (!hapticIntent || disabled) return;
  /* Lazy: the press primitive must not pull expo-haptics/AsyncStorage into
     every surface that merely renders a button. */
  (require("@/lib/haptics") as { haptic: (intent: HapticIntent) => void }).haptic(hapticIntent);
 };
 return <AnimatedPressable {...props} android_ripple={disabled ? undefined : props.android_ripple ?? (Platform?.OS === "android" ? { color: "rgba(255,255,255,0.14)", foreground: true, borderless: false } : undefined)} disabled={disabled} ref={(node: View | null) => {
  host(node); if (typeof ref === "function") ref(node); else if (ref) ref.current = node;
 }} sourceStyle={typeof style === "function" ? style : undefined} style={typeof style === "function" ? movement : [style, movement]}
 onPressIn={event => {
  if (recordOrigin && !disabled && !tab && (onPress || props.onLongPress)) {
  runOnUI(() => { "worklet"; const rect = measure(host); if (rect && rect.width > 0 && rect.height > 0) pressedOrigin.value = { x: rect.pageX, y: rect.pageY, width: rect.width, height: rect.height, at: Date.now() }; })();
  }
  if (!disabled && springEnabled && !getReducedMotion()) scale.value = withSpring(tab ? MOTION_DISTANCE.tabPress : pressScale, MOTION.spatial.fast);
  if (!disabled && stateLayer) pressedLayer.value = getReducedMotion() ? withTiming(1, MOTION_TIMING.reduced) : withSpring(1, MOTION.effects.fast);
  onPressIn?.(event);
 }} onPressOut={event => {
  scale.value = springEnabled && !getReducedMotion() ? (tab ? withSequence(withSpring(MOTION_DISTANCE.tabPeak, MOTION.spatial.fast), withSpring(1, MOTION.spatial.fast)) : withSpring(1, MOTION.spatial.fast)) : 1;
  if (stateLayer) pressedLayer.value = getReducedMotion() ? withTiming(0, MOTION_TIMING.reduced) : withSpring(0, MOTION.effects.fast);
  onPressOut?.(event);
 }} onLongPress={props.onLongPress ? event => {
  if (!onPress) fireHaptic();
  props.onLongPress?.(event);
 } : undefined} onPress={onPress ? event => {
  if (disabled) return;
  fireHaptic();
  onPress(event);
 } : undefined}>{children}</AnimatedPressable>;
});
