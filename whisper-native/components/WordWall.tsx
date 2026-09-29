import { memo, useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { GLASS } from "@/lib/theme";
import { whisperLane } from "@/lib/whisperWords";

type Variant = "auth" | "home";

type Lane = {
  key: string;
  position: {
    left?: number | `${number}%`;
    right?: number | `${number}%`;
    top?: number | `${number}%`;
    bottom?: number | `${number}%`;
  };
  rotate: number;
  phase: number;
  rotation: number;
  size: number;
};

const AUTH_LANES: readonly Lane[] = [
  { key: "a0", position: { left: "-4%", top: "12%" }, rotate: -14, phase: 0, rotation: 0, size: 44 },
  { key: "a1", position: { right: "-3%", top: "27%" }, rotate: 11, phase: 0.28, rotation: 7, size: 34 },
  { key: "a2", position: { left: "7%", bottom: "20%" }, rotate: 9, phase: 0.56, rotation: 15, size: 32 },
  { key: "a3", position: { right: "3%", bottom: "10%" }, rotate: -10, phase: 0.84, rotation: 23, size: 46 },
];

const HOME_LANES: readonly Lane[] = [
  { key: "h0", position: { right: "18%", top: "26%" }, rotate: -9, phase: 0, rotation: 0, size: 26 },
  { key: "h1", position: { right: "7%", top: "55%" }, rotate: 7, phase: 0.37, rotation: 11, size: 22 },
  { key: "h2", position: { right: "28%", bottom: "8%" }, rotate: -4, phase: 0.68, rotation: 23, size: 24 },
];

function laneTexts(lanes: readonly Lane[]) {
  return lanes.map((lane, index) => whisperLane(index, lanes.length, lane.rotation));
}

const AUTH_TEXTS = laneTexts(AUTH_LANES);
const HOME_TEXTS = laneTexts(HOME_LANES);

function MorphLane({
  words,
  phase,
  baseOpacity,
  textStyle,
  reducedMotion,
}: {
  words: readonly string[];
  phase: number;
  baseOpacity: number;
  textStyle: any;
  reducedMotion: boolean;
}) {
  const [index, setIndex] = useState(0);
  const opacity = useSharedValue(baseOpacity);

  useEffect(() => {
    opacity.value = withTiming(baseOpacity, { duration: 500, easing: Easing.out(Easing.quad) });
  }, [baseOpacity, opacity]);

  useEffect(() => {
    if (reducedMotion || words.length < 2) return;
    let cancelled = false;
    let interval: ReturnType<typeof setInterval> | null = null;
    let swapTimer: ReturnType<typeof setTimeout> | null = null;
    const initialDelay = Math.round(phase * 3200);

    const tick = () => {
      opacity.value = withTiming(0.04, { duration: 420, easing: Easing.out(Easing.quad) });
      swapTimer = setTimeout(() => {
        if (cancelled) return;
        setIndex((current) => (current + 1) % words.length);
        opacity.value = withTiming(baseOpacity, { duration: 680, easing: Easing.out(Easing.cubic) });
      }, 240);
    };

    const startTimer = setTimeout(() => {
      if (cancelled) return;
      tick();
      interval = setInterval(tick, 3800);
    }, initialDelay);

    return () => {
      cancelled = true;
      clearTimeout(startTimer);
      if (swapTimer) clearTimeout(swapTimer);
      if (interval) clearInterval(interval);
    };
  }, [baseOpacity, opacity, phase, reducedMotion, words]);

  const animatedStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  return (
    <Animated.View style={animatedStyle}>
      <Text style={textStyle}>{words[index]}</Text>
    </Animated.View>
  );
}

function WordWallImpl({ variant }: { variant: Variant }) {
  const dark = GLASS.tint === "dark";
  const reducedMotion = useReducedMotion();
  const lanes = variant === "auth" ? AUTH_LANES : HOME_LANES;
  const texts = variant === "auth" ? AUTH_TEXTS : HOME_TEXTS;
  const baseOpacity = variant === "auth" ? (dark ? 0.16 : 0.1) : dark ? 0.11 : 0.09;
  const ink = dark ? "rgba(255,255,255,0.92)" : "rgba(22,23,44,0.92)";
  const laneStyle = useMemo(
    () => [
      styles.word,
      {
        color: ink,
      },
    ],
    [ink]
  );

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFillObject, styles.root]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {lanes.map((lane, index) => (
        <View key={lane.key} style={[styles.lane, lane.position, { transform: [{ rotate: `${lane.rotate}deg` }] }]}>
          <MorphLane
            words={texts[index]}
            phase={lane.phase}
            baseOpacity={baseOpacity}
            textStyle={[laneStyle, { fontSize: lane.size }]}
            reducedMotion={reducedMotion}
          />
        </View>
      ))}
    </View>
  );
}

export const WordWall = memo(WordWallImpl);

const styles = StyleSheet.create({
  root: {
    overflow: "hidden",
  },
  lane: {
    position: "absolute",
  },
  word: {
    fontWeight: "900",
    textTransform: "uppercase",
    letterSpacing: -0.8,
    includeFontPadding: false,
  },
});
