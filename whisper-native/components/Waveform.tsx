import { useMemo } from "react";
import Svg, { Path } from "react-native-svg";
import { StyleSheet } from "react-native";

import { useSkiaCanvases } from "@/components/skia/loadSkiaCanvases";
import { normalizePeaks } from "@/lib/skiaFinesse";
import { COLORS, useStyles } from "@/lib/theme";

/**
 * A voice note's waveform.
 *
 * Played bars are filled with the brand cyan and the rest sit in a muted grey,
 * so the bar row is also the progress indicator — the same thing the web app's
 * `VoicePlayer` does, and the reason a voice bubble needs no separate scrubber.
 *
 * The bars are drawn from the 0–100 amplitude array stored with the message, so
 * a recording made on a phone and played on the web shows the same shape, and
 * neither client has to decode the file to draw it.
 *
 * Phase C: painted by one Skia canvas (rounded bars, GPU) once the lazy
 * Skia module loads; until then — or if Skia is unavailable in the binary —
 * the original two-path SVG renders with identical geometry
 * (lib/skiaFinesse.ts `waveformBarRects` mirrors the path math below), so
 * the swap never shifts the bubble. Colours are caller-provided theme
 * tokens: in mono the accent is already near-white, so no colour logic
 * lives here.
 */
export function Waveform({
  peaks,
  progress = 0,
  bars = 34,
  height = 28,
  color = COLORS.cyan,
  inactiveColor = "rgba(255,255,255,0.22)",
}: {
  peaks: number[];
  /** 0–1 playback position. */
  progress?: number;
  bars?: number;
  height?: number;
  color?: string;
  inactiveColor?: string;
}) {
  const styles = useStyles(makeStyles);
  const canvases = useSkiaCanvases();
  const count = Math.max(1, Math.min(80, Math.floor(Number.isFinite(bars) ? bars : 34)));
  const samples = useMemo(() => normalizePeaks(peaks, count), [peaks, count]);
  const playedUpTo = Math.floor(Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0)) * count);
  const paths = useMemo(() => {
    let active = "", inactive = "";
    samples.forEach((sample, index) => {
      const amplitude = Number.isFinite(sample) ? Math.max(0, Math.min(100, sample)) : 0;
      const barHeight = Math.max(3, amplitude / 100 * height);
      const x = index * 4.5 + 1.25;
      const segment = `M${x},${(height - barHeight) / 2 + 1.25}V${(height + barHeight) / 2 - 1.25}`;
      if (index <= playedUpTo) active += segment; else inactive += segment;
    });
    return { active, inactive };
  }, [samples, height, playedUpTo]);

  if (canvases) {
    const { WaveformCanvas } = canvases;
    return (
      <WaveformCanvas
        peaks={peaks}
        progress={progress}
        bars={bars}
        height={height}
        color={color}
        inactiveColor={inactiveColor}
      />
    );
  }
  // Two native paths instead of one React/native view per waveform bar.
  return <Svg width={count * 4.5 - 2} height={height} viewBox={`0 0 ${count * 4.5 - 2} ${height}`} style={styles.canvas} accessible={false}>
    <Path d={paths.inactive} stroke={inactiveColor} strokeWidth={2.5} strokeLinecap="round" />
    <Path d={paths.active} stroke={color} strokeWidth={2.5} strokeLinecap="round" />
  </Svg>;

}

const makeStyles = () => StyleSheet.create({ canvas: { flexShrink: 1 } });
