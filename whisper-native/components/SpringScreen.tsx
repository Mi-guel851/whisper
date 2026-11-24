import React, { createContext, useContext, useEffect, type ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { getReducedMotion, useReducedMotion } from "@/lib/reducedMotion";
import { SPRINGS } from "@/lib/springs";
import { COLORS, useStyles } from "@/lib/theme";
const Entered = createContext(false);
type Props = { children: ReactNode; style?: StyleProp<ViewStyle>; backgroundColor?: string };
/** One entrance per mounted scene. A stable canvas remains opaque, so auth
 * cannot flash the light theme and nested Screen shells cannot double-bounce. */
export function SpringScreen(props: Props) {
 const nested = useContext(Entered);
 return nested ? <View style={[{ flex: 1 }, props.style]}>{props.children}</View> : <MountedScene {...props}/>;
}
function MountedScene({ children, style, backgroundColor }: Props) {
 const reduced = useReducedMotion();
 const canvas = useStyles(() => ({ root: { flex: 1, backgroundColor: backgroundColor ?? COLORS.background } }));
 const progress = useSharedValue(1);
 useEffect(() => {
  if (!getReducedMotion()) { progress.value = 0; progress.value = withSpring(1, SPRINGS.gentle); }
  return () => cancelAnimation(progress);
 }, [progress]);
 useEffect(() => { if (reduced) { cancelAnimation(progress); progress.value = 1; } }, [reduced, progress]);
 const movement = useAnimatedStyle(() => ({ opacity: Math.max(.01, Math.min(1, progress.value)), transform: [{ translateY: 12 * (1 - progress.value) }] }));
 return <Entered.Provider value={true}><View style={[canvas.root, style]}><Animated.View style={[{ flex: 1 }, movement]}>{children}</Animated.View></View></Entered.Provider>;
}
