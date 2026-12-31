import { MOTION } from "@/lib/motion";
import { clampSheetVelocity } from "@/lib/sheetPhysics";
import { ReactNode, useEffect } from "react";
import { StyleSheet } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSpring, cancelAnimation } from "react-native-reanimated";

/** Zoom stays on the UI thread. A vertical drag at rest dismisses the viewer.
 *  The dismiss hands its release velocity to `onClose` so the reverse morph
 *  into the feed row inherits the throw instead of restarting from rest;
 *  a settle-back spring inherits it too (lib/sheetPhysics.ts). */
export function ZoomablePhoto({ children, onClose }: { children: ReactNode; onClose: (velocityY?: number) => void }) {
  const scale = useSharedValue(1);
  const base = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const originX = useSharedValue(0);
  const originY = useSharedValue(0);
  useEffect(() => () => { cancelAnimation(scale); cancelAnimation(x); cancelAnimation(y); }, [scale, x, y]);
  const pinch = Gesture.Pinch().onStart(() => { base.value = scale.value; }).onUpdate(event => {
    scale.value = Math.max(1, Math.min(4, base.value * event.scale));
  });
  const pan = Gesture.Pan().onStart(() => { originX.value = x.value; originY.value = y.value; }).onUpdate(event => {
    x.value = scale.value > 1 ? originX.value + event.translationX : 0;
    y.value = scale.value > 1 ? originY.value + event.translationY : event.translationY;
  }).onEnd(event => {
    if (scale.value <= 1 && Math.abs(event.translationY) > 100) {
      runOnJS(onClose)(clampSheetVelocity(event.velocityY));
      return;
    }
    if (scale.value <= 1) {
      x.value = withSpring(0, { ...MOTION.spatial.fast, velocity: clampSheetVelocity(event.velocityX) });
      y.value = withSpring(0, { ...MOTION.spatial.fast, velocity: clampSheetVelocity(event.velocityY) });
    }
  });
  const reset = Gesture.Tap().numberOfTaps(2).onEnd(() => {
    scale.value = withSpring(scale.value > 1 ? 1 : 2, MOTION.spatial.fast);
    x.value = withSpring(0, MOTION.spatial.fast); y.value = withSpring(0, MOTION.spatial.fast);
  });
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }] }));
  return <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, reset)}>
    <Animated.View style={[StyleSheet.absoluteFill, style]}>{children}</Animated.View>
  </GestureDetector>;
}
