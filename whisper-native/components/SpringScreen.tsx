import React, { createContext, useContext, useEffect, type ReactNode } from "react";
import { AppState, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { getReducedMotion, useReducedMotion } from "@/lib/reducedMotion";
import { MOTION, MOTION_TIMING } from "@/lib/motion";
import { COLORS, useStyles } from "@/lib/theme";
const Entered = createContext(false);
type Props = { children: ReactNode; style?: StyleProp<ViewStyle>; backgroundColor?: string; instant?: boolean };
/** One entrance per mounted scene. A stable canvas remains opaque, so auth
 * cannot flash the light theme and nested Screen shells cannot double-bounce.
 * `instant` paints a pushed scene in its final position on the first frame:
 * the native fade already supplies the transition, so a second JS entrance
 * would only delay the page's content behind the native window. */
export function SpringScreen(props: Props) {
 const nested = useContext(Entered);
 return nested ? <View style={[{ flex: 1 }, props.style]}>{props.children}</View> : <MountedScene {...props}/>;
}
function MountedScene({ children, style, backgroundColor, instant = false }: Props) {
 const reduced = useReducedMotion();
 const canvas = useStyles(() => ({ root: { flex: 1, backgroundColor: backgroundColor ?? COLORS.background } }));
 const progress = useSharedValue(instant ? 1 : 0);
 useEffect(() => {
  if (instant) { progress.value = 1; return; }
  if (!getReducedMotion()) {
   progress.value = 0;
   progress.value = withSpring(1, MOTION.spatial.slow);
   /* A cold launch can starve the UI thread before the spring commits. The
      page used to sit at opacity 0.01 (a white wash over the dashboard) until
      the app was backgrounded and resumed. The entrance is now movement-only,
      and this rescue settles it even if the animation never started. */
   const rescue = setTimeout(() => { progress.value = withTiming(1, MOTION_TIMING.fast); }, 700);
   return () => { clearTimeout(rescue); cancelAnimation(progress); };
  }
  return () => cancelAnimation(progress);
 }, [progress, instant]);
 useEffect(() => { if (reduced) { cancelAnimation(progress); progress.value = 1; } }, [reduced, progress]);
 useEffect(() => {
  const sub = AppState.addEventListener("change", (state) => {
   if (state === "active") progress.value = 1;
  });
  return () => sub.remove();
 }, [progress]);
 const movement = useAnimatedStyle(() => ({ transform: [{ translateY: 12 * (1 - progress.value) }] }));
 return <Entered.Provider value={true}><View style={[canvas.root, style]}><Animated.View style={[{ flex: 1 }, movement]}>{children}</Animated.View></View></Entered.Provider>;
}
