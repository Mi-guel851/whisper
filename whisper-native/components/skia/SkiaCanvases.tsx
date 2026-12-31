import { Canvas, Group, LinearGradient, RoundedRect } from "@shopify/react-native-skia";
import { useMemo } from "react";
import { StyleSheet } from "react-native";
import { useDerivedValue, type SharedValue } from "react-native-reanimated";

import {
  liveWaveBarHeight,
  shimmerBand,
  waveformBarRects,
  type SkeletonShape,
  type SkiaSkeletonPalette,
} from "@/lib/skiaFinesse";

/**
 * The ONLY module that statically imports Skia for the Phase C surfaces, and
 * it is itself only ever reached through the lazy loader in
 * ./loadSkiaCanvases — so Skia initialises when a skeleton or voice surface
 * first mounts, never on cold start / instant open (same rule DissolveRow
 * set for the chat dust effect). Every painter here is one Canvas drawing
 * many shapes: that is where Skia pays (one GPU surface, UI-thread derived
 * values, zero per-frame JS), and each has a non-Skia fallback with
 * identical geometry in lib/skiaFinesse.ts.
 */

export function SkeletonShimmerCanvas({
  shapes,
  width,
  height,
  palette,
  progress,
}: {
  shapes: SkeletonShape[];
  width: number;
  height: number;
  palette: SkiaSkeletonPalette;
  progress: SharedValue<number>;
}) {
  const gradientStart = useDerivedValue(() => ({ x: shimmerBand(progress.value, width).startX, y: 0 }));
  const gradientEnd = useDerivedValue(() => ({ x: shimmerBand(progress.value, width).endX, y: 0 }));
  const sheenColors = useMemo(
    () => ["rgba(255,255,255,0)", palette.sheen, "rgba(255,255,255,0)"],
    [palette.sheen]
  );
  return (
    <Canvas pointerEvents="none" accessible={false} style={{ width, height }}>
      {shapes.map((shape, index) => (
        <RoundedRect
          key={`base-${index}`}
          x={shape.x}
          y={shape.y}
          width={shape.width}
          height={shape.height}
          r={shape.radius}
          color={palette[shape.tone]}
        />
      ))}
      {/* The sheen pass: the same shapes repainted with one travelling
          gradient. Card shells are excluded — the band should sweep the
          placeholder ink, not light up the card behind it. */}
      <Group>
        {shapes
          .filter((shape) => shape.tone !== "card")
          .map((shape, index) => (
            <RoundedRect
              key={`sheen-${index}`}
              x={shape.x}
              y={shape.y}
              width={shape.width}
              height={shape.height}
              r={shape.radius}
            >
              <LinearGradient start={gradientStart} end={gradientEnd} colors={sheenColors} />
            </RoundedRect>
          ))}
      </Group>
    </Canvas>
  );
}

export function WaveformCanvas({
  peaks,
  progress,
  bars,
  height,
  color,
  inactiveColor,
}: {
  peaks: number[];
  progress: number;
  bars: number;
  height: number;
  color: string;
  inactiveColor: string;
}) {
  const { width, rects } = useMemo(
    () => waveformBarRects(peaks, bars, height, progress),
    [peaks, bars, height, progress]
  );
  return (
    <Canvas pointerEvents="none" accessible={false} style={[styles.shrink, { width, height }]}>
      {rects.map((rect, index) => (
        <RoundedRect
          key={index}
          x={rect.x}
          y={rect.y}
          width={rect.width}
          height={rect.height}
          r={rect.radius}
          color={rect.played ? color : inactiveColor}
        />
      ))}
    </Canvas>
  );
}

function LiveBar({
  index,
  bars,
  height,
  active,
  metering,
  phase,
  color,
  inactiveColor,
}: {
  index: number;
  bars: number;
  height: number;
  active: boolean;
  metering: SharedValue<number>;
  phase: SharedValue<number>;
  color: string;
  inactiveColor: string;
}) {
  // UI-thread derived values: the meter (~10 Hz) and the phase loop move the
  // bars without a single JS render or per-frame callback.
  const barHeight = useDerivedValue(
    () =>
      liveWaveBarHeight({ index, bars, height, phase: phase.value, metering: metering.value, active }).height
  );
  const barY = useDerivedValue(() => (height - barHeight.value) / 2);
  const opacity = useDerivedValue(
    () =>
      liveWaveBarHeight({ index, bars, height, phase: phase.value, metering: metering.value, active }).opacity
  );
  return (
    <RoundedRect
      x={index * 4.5}
      y={barY}
      width={2.5}
      height={barHeight}
      r={1.25}
      color={active ? color : inactiveColor}
      opacity={opacity}
    />
  );
}

export function LiveWaveformCanvas({
  metering,
  phase,
  active,
  bars,
  height,
  color,
  inactiveColor,
}: {
  metering: SharedValue<number>;
  phase: SharedValue<number>;
  active: boolean;
  bars: number;
  height: number;
  color: string;
  inactiveColor: string;
}) {
  const width = bars * 4.5 - 2;
  return (
    <Canvas pointerEvents="none" accessible={false} style={{ width, height }}>
      {Array.from({ length: bars }, (_, index) => (
        <LiveBar
          key={index}
          index={index}
          bars={bars}
          height={height}
          active={active}
          metering={metering}
          phase={phase}
          color={color}
          inactiveColor={inactiveColor}
        />
      ))}
    </Canvas>
  );
}

const styles = StyleSheet.create({ shrink: { flexShrink: 1 } });
