import React, { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { pressedOrigin } from "@/lib/motionOrigin";
import { getReducedMotion } from "@/lib/reducedMotion";
import { SPRINGS } from "@/lib/springs";
let sequence = 0;
const listeners = new Set<(id: number) => void>();
/** Called only after the existing transfer success path has confirmed payment. */
export function celebrateCoinTip() { if (!getReducedMotion()) for (const listener of listeners) listener(++sequence); }
export function CoinBurstLayer() {
 const [shot, setShot] = useState<number | null>(null);
 useEffect(() => { const onShot = (id: number) => setShot(id); listeners.add(onShot); return () => { listeners.delete(onShot); }; }, []);
 return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>{shot !== null ? [0, 1, 2, 3].map(index => <Coin key={`${shot}:${index}`} index={index} onDone={() => setShot(current => current === shot ? null : current)}/>) : null}</View>;
}
function Coin({ index, onDone }: { index: number; onDone: () => void }) {
 const progress = useSharedValue(0), alpha = useSharedValue(1);
 const origin = useSharedValue(pressedOrigin.value);
 useEffect(() => { progress.value = withSpring(1, SPRINGS.gentle); alpha.value = withTiming(0, { duration: 950 }, finished => { if (finished && index === 0) runOnJS(onDone)(); }); return () => { cancelAnimation(progress); cancelAnimation(alpha); }; }, [progress, alpha, index, onDone]);
 const style = useAnimatedStyle(() => { const rect = origin.value; const angle = (-150 + index * 40) * Math.PI / 180;
  return { opacity: alpha.value, left: (rect?.x ?? 0) + (rect?.width ?? 0) / 2 - 9, top: (rect?.y ?? 0) + (rect?.height ?? 0) / 2 - 9,
   transform: [{ translateX: Math.cos(angle) * 65 * progress.value }, { translateY: Math.sin(angle) * 65 * progress.value }, { rotate: `${progress.value * (index - 1.5) * 45}deg` }, { scale: 1 - .35 * progress.value }] };
 });
 return <Animated.View style={[{ position: "absolute" }, style]}><Ionicons name="logo-bitcoin" size={20} color="#F5B83D"/></Animated.View>;
}
