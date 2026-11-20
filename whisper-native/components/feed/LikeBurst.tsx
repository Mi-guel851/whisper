import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { COLORS } from "@/lib/theme";

const HEARTS = [
  { x: -22, y: -30, rotate: -22, delay: 0, size: 11 },
  { x: -10, y: -40, rotate: -8, delay: 30, size: 13 },
  { x: 2, y: -44, rotate: 4, delay: 10, size: 12 },
  { x: 14, y: -34, rotate: 16, delay: 50, size: 11 },
  { x: 24, y: -22, rotate: 26, delay: 20, size: 10 },
  { x: -18, y: -16, rotate: -28, delay: 60, size: 10 },
  { x: 8, y: -18, rotate: 12, delay: 40, size: 9 },
  { x: -2, y: -28, rotate: -4, delay: 15, size: 14 },
];

function BurstHeart({
  x,
  y,
  rotate,
  delay,
  size,
  play,
}: {
  x: number;
  y: number;
  rotate: number;
  delay: number;
  size: number;
  play: number;
}) {
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = 0;
    progress.value = withDelay(delay, withTiming(1, { duration: 720 }));
  }, [delay, play, progress]);
  const style = useAnimatedStyle(() => ({
    opacity: progress.value < 0.18 ? progress.value / 0.18 : 1 - (progress.value - 0.18) / 0.82,
    transform: [
      { translateX: x * progress.value },
      { translateY: y * progress.value },
      { scale: 0.35 + progress.value * 0.85 },
      { rotate: `${rotate * progress.value}deg` },
    ],
  }));
  return (
    <Animated.View style={[styles.heart, { width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2 }, style]}>
      <Ionicons name="heart" size={size} color={COLORS.info} />
    </Animated.View>
  );
}

/** A cluster of blue hearts that leaves the icon only on the unlike → like edge. */
export function LikeBurst({ active }: { active: boolean }) {
  const reduced = useReducedMotion();
  const was = useRef(active);
  const [play, setPlay] = useState(0);
  useEffect(() => {
    if (active && !was.current && !reduced) setPlay((value) => value + 1);
    was.current = active;
  }, [active, reduced]);
  if (!play) return null;
  return (
    <View pointerEvents="none" style={styles.burst}>
      {HEARTS.map((heart, index) => (
        <BurstHeart key={`${play}-${index}`} play={play} {...heart} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  burst: { position: "absolute", left: "50%", top: "50%", width: 0, height: 0, zIndex: 2, overflow: "visible" },
  heart: { position: "absolute", left: 0, top: 0 },
});
