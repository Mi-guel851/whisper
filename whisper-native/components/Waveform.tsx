import { useMemo } from "react";
import Svg, { Path } from "react-native-svg";
import { StyleSheet } from "react-native";

import { COLORS, GLASS, useStyles } from "@/lib/theme";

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
 */
export function Waveform({
  peaks,
  progress = 0,
  bars = 34,
  height = 28,
  color = COLORS.cyan,
  inactiveColor = GLASS.tint === "dark" ? "rgba(255,255,255,0.22)" : "rgba(22,23,44,0.22)",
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
  const count = Math.max(1, Math.min(80, Math.floor(Number.isFinite(bars) ? bars : 34)));
  const samples = useMemo(() => normalize(peaks, count), [peaks, count]);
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
  // Two native paths instead of one React/native view per waveform bar.
  return <Svg width={count * 4.5 - 2} height={height} viewBox={`0 0 ${count * 4.5 - 2} ${height}`} style={styles.canvas} accessible={false}>
    <Path d={paths.inactive} stroke={inactiveColor} strokeWidth={2.5} strokeLinecap="round" />
    <Path d={paths.active} stroke={color} strokeWidth={2.5} strokeLinecap="round" />
  </Svg>;

}

/**
 * Resamples an arbitrary-length peak array to exactly `bars` values.
 *
 * Averaging, not every-Nth: a 5-minute note recorded at 10 samples/sec holds
 * 3000 peaks, and stepping through them would draw a waveform that is really a
 * sample of the audio rather than its shape. Averaging keeps the envelope.
 */
function normalize(peaks: number[], bars: number): number[] {
  if (peaks.length === 0) return new Array(bars).fill(12);
  if (peaks.length === bars) return peaks;

  const output: number[] = [];
  const step = peaks.length / bars;

  for (let index = 0; index < bars; index += 1) {
    const start = Math.floor(index * step);
    const end = Math.max(start + 1, Math.floor((index + 1) * step));
    let total = 0;
    for (let cursor = start; cursor < end && cursor < peaks.length; cursor += 1) {
      total += peaks[cursor];
    }
    output.push(Math.round(total / (end - start)));
  }

  return output;
}

const makeStyles = () => StyleSheet.create({ canvas: { flexShrink: 1 } });
