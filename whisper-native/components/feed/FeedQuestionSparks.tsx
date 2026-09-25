import React, { memo, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import Svg, { G, Path } from "react-native-svg";

import { LUCIDE_NODES, LucideNodes, lucidePathData, type LucideGlyphName } from "@/components/icons/Lucide";

import type { DrawerTokens } from "./drawerTokens";

/**
 * The twinkling cluster in the top-right of "Today's question" — a port of the
 * web `components/feed/FeedQuestionSparks.tsx` and its `feedSparkPop`
 * keyframes in globals.css.
 *
 * Three fixed slots, three glyphs each. Every glyph runs the same 9s cycle,
 * delayed by its slot's offset plus a third of the cycle per glyph, so each
 * slot twinkles through its glyphs and no two slots are ever in step. As on
 * the web the cycle starts when the drawer opens, and a glyph holds the first
 * keyframe (invisible) until its delay has run — `animation-fill-mode: both`.
 *
 * The glow is the web's `filter: drop-shadow(0 0 5px currentColor)`. SVG
 * filters in react-native-svg blur at a different scale per platform (Android
 * ignores screen density), so the halo is built from the glyph itself: widened
 * copies of its strokes at low opacity, stacked so the coverage falls off like
 * the Gaussian (σ = 2.5px) the browser uses.
 */

const CYCLE_S = 9;
const STROKE = 2.2;

type Tone = "purple" | "pink" | "accentFrom";

type Slot = {
  top: number;
  right: number;
  size: number;
  tone: Tone;
  delay: number;
  icons: readonly LucideGlyphName[];
};

const SLOTS: readonly Slot[] = [
  { top: 6, right: 4, size: 18, tone: "purple", delay: 0, icons: ["sparkles", "star", "zap"] },
  { top: 30, right: 34, size: 13, tone: "pink", delay: 1.15, icons: ["heart", "flame", "sparkle"] },
  { top: 44, right: 11, size: 15, tone: "accentFrom", delay: 2.4, icons: ["message-circle", "moon", "ghost"] },
];

/* `feedSparkPop`, one track per property: 0% and 100% hold the hidden pose,
   5% overshoots, 9% settles, 22%→30% shrinks away. Each segment is eased with
   `--ease-out-quint`, as `animation-timing-function` applies per keyframe. */
const OPACITY_AT = [0, 0.05, 0.22, 0.3, 1] as const;
const OPACITY = [0, 1, 1, 0, 0] as const;
const POSE_AT = [0, 0.05, 0.09, 0.22, 0.3, 1] as const;
const SCALE = [0.4, 1.08, 1, 1, 0.55, 0.4] as const;
const ROTATE = [-14, 0, 0, 0, 12, -14] as const;

const EASE_OUT_QUINT = Easing.bezierFn(0.22, 1, 0.36, 1);

function sampleTrack(progress: number, at: readonly number[], values: readonly number[]): number {
  "worklet";
  for (let index = 1; index < at.length; index += 1) {
    if (progress <= at[index]) {
      const span = at[index] - at[index - 1];
      const local = span > 0 ? (progress - at[index - 1]) / span : 1;
      return values[index - 1] + (values[index] - values[index - 1]) * EASE_OUT_QUINT(local);
    }
  }
  return values[values.length - 1];
}

/* --- Glow ---------------------------------------------------------------- */

/**
 * `drop-shadow(0 0 5px)` is a Gaussian with σ = 2.5px. A blur adds up light
 * from every stroke near a point, where stacked bands can only follow the
 * nearest one, so the bands use a slightly wider σ and a small gain. Both were
 * fitted against Chromium renders of the web sparks: across all nine glyphs,
 * in both themes, they minimise the per-pixel difference and leave no overall
 * bias in brightness.
 */
/** All glow is off app-wide — the sparks draw as plain glyphs. */
const GLOW_ENABLED = false;
const GLOW_SIGMA = 3;
const GLOW_GAIN = 1.1;
/** Canvas margin around the glyph for the halo — 3σ, rounded up. */
const GLOW_PAD = 8;
/** Outer edges of the halo's bands, as distance from a stroke's centreline (px). */
const GLOW_BANDS = [1.25, 2.5, 3.75, 5, 6.25, 7.5] as const;

function erf(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * z);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const value = 1 - poly * Math.exp(-z * z);
  return x >= 0 ? value : -value;
}

/**
 * Stroke layers for a glyph drawn at `size`px: each band's half-width and the
 * opacity that makes the stacked coverage match a blurred stroke of the
 * glyph's width at the band's midpoint. Solved from the outside in, since
 * every band also sits under all the wider ones.
 */
function glowLayers(size: number): { halfWidth: number; opacity: number }[] {
  const stroke = (STROKE * size) / 24;
  const blurred = (d: number) => {
    const k = GLOW_SIGMA * Math.SQRT2;
    return 0.5 * (erf((d + stroke / 2) / k) - erf((d - stroke / 2) / k));
  };
  const layers: { halfWidth: number; opacity: number }[] = [];
  let outside = 0; // coverage already contributed by the wider bands
  for (let index = GLOW_BANDS.length - 1; index >= 0; index -= 1) {
    const inner = index === 0 ? 0 : GLOW_BANDS[index - 1];
    const target = Math.min(0.95, GLOW_GAIN * blurred((inner + GLOW_BANDS[index]) / 2));
    const opacity = outside >= 1 ? 0 : Math.max(0, 1 - (1 - target) / (1 - outside));
    layers.push({ halfWidth: GLOW_BANDS[index], opacity });
    outside = 1 - (1 - outside) * (1 - opacity);
  }
  return layers;
}

const SparkGlyph = memo(function SparkGlyph({ name, size, color }: { name: LucideGlyphName; size: number; color: string }) {
  const canvas = size + GLOW_PAD * 2;
  const scale = size / 24;
  const nodes = LUCIDE_NODES[name];
  const outline = useMemo(() => lucidePathData(nodes), [nodes]);
  const layers = useMemo(() => glowLayers(size), [size]);
  return (
    <Svg width={canvas} height={canvas} viewBox={`0 0 ${canvas} ${canvas}`}>
      <G transform={`translate(${GLOW_PAD} ${GLOW_PAD}) scale(${scale})`}>
        {/* The glyph as a single outline, so crossing strokes glow once, as a blur of the glyph does. */}
        {/* Glow halo retired: nothing on native glows. The layers are kept
            computed-but-unused only so the canvas geometry stays identical. */}
        {GLOW_ENABLED
          ? layers.map((layer) => (
              <Path
                key={layer.halfWidth}
                d={outline}
                fill="none"
                stroke={color}
                strokeOpacity={layer.opacity}
                strokeWidth={(2 * layer.halfWidth) / scale}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))
          : null}
        <LucideNodes nodes={nodes} color={color} strokeWidth={STROKE} />
      </G>
    </Svg>
  );
});

function Spark({
  slot,
  index,
  color,
  clock,
  reducedMotion,
}: {
  slot: Slot;
  index: number;
  color: string;
  clock: SharedValue<number>;
  reducedMotion: boolean;
}) {
  const delay = slot.delay + (index * CYCLE_S) / slot.icons.length;
  const animated = useAnimatedStyle(() => {
    if (reducedMotion) {
      // One glyph per slot holds still, at the web's reduced-motion 0.85.
      return { opacity: index === 0 ? 0.85 : 0, transform: [{ scale: 1 }, { rotate: "0deg" }] };
    }
    const local = clock.value - delay;
    const progress = local <= 0 ? 0 : (local % CYCLE_S) / CYCLE_S;
    return {
      opacity: sampleTrack(progress, OPACITY_AT, OPACITY),
      transform: [
        { scale: sampleTrack(progress, POSE_AT, SCALE) },
        { rotate: `${sampleTrack(progress, POSE_AT, ROTATE)}deg` },
      ],
    };
  }, [reducedMotion, delay, index]);

  return (
    <Animated.View
      needsOffscreenAlphaCompositing
      style={[
        styles.spark,
        {
          top: slot.top - GLOW_PAD,
          right: slot.right - GLOW_PAD,
          width: slot.size + GLOW_PAD * 2,
          height: slot.size + GLOW_PAD * 2,
        },
        animated,
      ]}
    >
      <SparkGlyph name={slot.icons[index]} size={slot.size} color={color} />
    </Animated.View>
  );
}

function FeedQuestionSparksBase({
  tokens,
  clock,
  reducedMotion,
}: {
  tokens: DrawerTokens;
  /** Seconds since the drawer opened. */
  clock: SharedValue<number>;
  reducedMotion: boolean;
}) {
  return (
    <View pointerEvents="none" style={styles.sparks} testID="sparks">
      {SLOTS.map((slot, slotIndex) =>
        slot.icons.map((_, index) =>
          reducedMotion && index > 0 ? null : (
            <Spark
              key={`${slotIndex}-${index}`}
              slot={slot}
              index={index}
              color={tokens[slot.tone]}
              clock={clock}
              reducedMotion={reducedMotion}
            />
          ),
        ),
      )}
    </View>
  );
}

export const FeedQuestionSparks = memo(FeedQuestionSparksBase);

const styles = StyleSheet.create({
  // `.feed-sparks`: 5.75rem × 4.75rem, 0.75rem from the top, 0.875rem from the right.
  sparks: { position: "absolute", top: 12, right: 14, width: 92, height: 76 },
  spark: { position: "absolute" },
});
