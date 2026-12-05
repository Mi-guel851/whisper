import { memo, useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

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

const HOME_LANES: readonly Lane[] = [
  { key: "h0", position: { right: "18%", top: "26%" }, rotate: -9, phase: 0, rotation: 0, size: 26 },
  { key: "h1", position: { right: "7%", top: "55%" }, rotate: 7, phase: 0.37, rotation: 11, size: 22 },
  { key: "h2", position: { right: "28%", bottom: "8%" }, rotate: -4, phase: 0.68, rotation: 23, size: 24 },
];

function laneTexts(lanes: readonly Lane[]) {
  return lanes.map((lane, index) => whisperLane(index, lanes.length, lane.rotation));
}

const HOME_TEXTS = laneTexts(HOME_LANES);

/* ─────────────────────────────────────────────────────────────────────────
   THE AUTH DRIFT — the word wall as a slow marquee (2026-10, §3).

   Five full-width rows, alternating direction, 34–60 seconds per loop, each
   row the whole screen twice over so the seam is never visible: the track is
   two identical halves and the animation is exactly one half-width
   (translateX −50%), repeated, linear, on the UI thread — the render thread
   runs it at 60fps even while JS is busy with the keyboard. The words are
   `whisperLane` slices of the shared dictionary, so the wall carries the same
   vocabulary as the web's auth shell, row for row, at the same speeds.

   Low opacity (13% dark / 9% light) and a slight per-row slant keep it
   atmosphere; `AuthBackground` paints the vignette above it, and the form
   itself sits on fully opaque card surfaces — contrast is untouched.

   Reduced motion freezes the rows (present, still, no loop) — the same call
   the web's `prefers-reduced-motion` rule makes.
   ───────────────────────────────────────────────────────────────────────── */
type DriftRow = {
  key: string;
  top: `${number}%`;
  size: number;
  /** Seconds for one half-width shift — a full loop at this speed. */
  durationMs: number;
  leftward: boolean;
  rotate: number;
  /** whisperLane rotation, so rows never lead with the same word. */
  rotation: number;
};

const AUTH_ROWS: readonly DriftRow[] = [
  { key: "d0", top: "5%", size: 38, durationMs: 46_000, leftward: true, rotate: -3, rotation: 0 },
  { key: "d1", top: "23%", size: 24, durationMs: 60_000, leftward: false, rotate: 2, rotation: 11 },
  { key: "d2", top: "40%", size: 32, durationMs: 34_000, leftward: true, rotate: -1.5, rotation: 23 },
  { key: "d3", top: "57%", size: 22, durationMs: 52_000, leftward: false, rotate: 2.5, rotation: 31 },
  { key: "d4", top: "75%", size: 42, durationMs: 40_000, leftward: true, rotate: -2, rotation: 47 },
];

/** One row's half of the loop: the lane's words, doubled for width, joined
 *  by the wall's middot separator. Built once per row at module scope —
 *  deterministic, so both platforms render the same text in the same order. */
const AUTH_DRIFT_TEXTS: readonly string[] = AUTH_ROWS.map(
  (row, index) =>
    `${whisperLane(index, AUTH_ROWS.length, row.rotation).join(" · ")} · ${whisperLane(index, AUTH_ROWS.length, row.rotation).join(" · ")} · `
);

function DriftRowView({
  text,
  row,
  ink,
  rowOpacity,
  reducedMotion,
}: {
  text: string;
  row: DriftRow;
  ink: string;
  rowOpacity: number;
  reducedMotion: boolean;
}) {
  /* The shared value lives in the row so the parent never re-renders while
     typing — `AuthWordWall` is memoized, and rows animate entirely on the UI
     thread from here. Start at 0 (drifting left) or −50% (drifting right). */
  const shift = useSharedValue(row.leftward ? 0 : -50);

  useEffect(() => {
    if (reducedMotion) return undefined;
    shift.value = withRepeat(
      withTiming(row.leftward ? -50 : 0, { duration: row.durationMs, easing: Easing.linear }),
      -1,
      false
    );
    return () => cancelAnimation(shift);
  }, [reducedMotion, row.durationMs, row.leftward, shift]);

  const trackStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: `${shift.value}%` }],
  }));

  return (
    <View
      pointerEvents="none"
      style={[
        styles.driftRow,
        { top: row.top, opacity: rowOpacity, transform: [{ rotate: `${row.rotate}deg` }] },
      ]}
    >
      <Animated.View style={[styles.driftTrack, trackStyle]}>
        <Text numberOfLines={1} style={[styles.driftText, { fontSize: row.size, color: ink }]}>{text}</Text>
        <Text numberOfLines={1} style={[styles.driftText, { fontSize: row.size, color: ink }]}>{text}</Text>
      </Animated.View>
    </View>
  );
}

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
  
return () => { cancelAnimation(opacity); };
}, [baseOpacity, opacity]);

  useEffect(() => {
    if (reducedMotion || words.length < 2) return;
    let cancelled = false;
    let interval: ReturnType<typeof setInterval> | null = null;
    let swapTimer: ReturnType<typeof setTimeout> | null = null;
    const initialDelay = Math.round(phase * 3200);

    const tick = () => {
      opacity.value = withTiming(0.04, { duration: 420, easing: Easing.out(Easing.quad) });
      /* The timer is NOT the animation's clock — it is the word swap, which is
         React state. The fade-in below re-targets the same shared value, so the
         sequence survives a late timer. This is the allowed shape: a timeout
         that decides *when content changes*, never one that decides how long a
         curve runs. */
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
  const ink = dark ? "rgba(255,255,255,0.92)" : "rgba(22,23,44,0.92)";

  const homeTexts = useMemo(() => HOME_TEXTS, []);
  const homeOpacity = dark ? 0.11 : 0.09;
  const authOpacity = dark ? 0.13 : 0.09;

  if (variant === "auth") {
    return (
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.root]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {AUTH_ROWS.map((row, index) => (
          <DriftRowView
            key={row.key}
            row={row}
            text={AUTH_DRIFT_TEXTS[index]}
            ink={ink}
            rowOpacity={authOpacity}
            reducedMotion={reducedMotion}
          />
        ))}
      </View>
    );
  }

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.root]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {HOME_LANES.map((lane, index) => (
        <View key={lane.key} style={[styles.lane, lane.position, { transform: [{ rotate: `${lane.rotate}deg` }] }]}>
          <MorphLane
            words={homeTexts[index]}
            phase={lane.phase}
            baseOpacity={homeOpacity}
            textStyle={[styles.word, { color: ink, fontSize: lane.size }]}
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
  driftRow: {
    position: "absolute",
    left: "-6%",
    right: "-6%",
    overflow: "hidden",
  },
  driftTrack: {
    /* Shrink-to-fit: the row container clips, the track sizes to its two
       identical halves, so `translateX: -50%` is exactly one copy — a seam
       that is mathematically invisible instead of approximately so. */
    flexDirection: "row",
    alignSelf: "flex-start",
  },
  driftText: {
    flexShrink: 0,
    fontWeight: "900",
    textTransform: "uppercase",
    letterSpacing: -0.6,
    includeFontPadding: false,
  },
});
