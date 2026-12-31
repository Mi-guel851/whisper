/**
 * Phase C finesse — pure geometry/palette decisions for the Skia surfaces
 * (skeleton shimmer, voice waveforms). No React, no Skia import: this module
 * is unit-tested directly, and the canvas components stay thin painters over
 * these numbers. Keeping the math here is what lets the fallbacks (pulse
 * boxes, SVG bars, animated views) and the Skia painters share one geometry,
 * so swapping painters never shifts layout.
 */

export type SkeletonTone = "card" | "base" | "strong" | "tint";

export interface SkeletonShape {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  tone: SkeletonTone;
}

export interface SkiaSkeletonPalette {
  card: string;
  base: string;
  strong: string;
  tint: string;
  /** The travelling sheen band, painted over the shapes. */
  sheen: string;
}

/**
 * Placeholder inks per theme. Dark keeps the established charcoal/violet
 * skeleton ink (components/skeleton/primitives.tsx `skeletonInk`); mono is
 * strictly black-and-white — no violet tint may leak into Lights Out, and
 * every wash stays visible on pure black without flashing white-hot.
 * Placeholders carry no text, so AA here means "perceptible, never glaring":
 * base/strong/tint sit at 0.08–0.16 alpha over #000 in both themes.
 */
export function skiaSkeletonPalette(paletteId: "dark" | "mono"): SkiaSkeletonPalette {
  if (paletteId === "mono") {
    return {
      card: "#16181C",
      base: "rgba(231,233,234,0.08)",
      strong: "rgba(231,233,234,0.13)",
      tint: "rgba(231,233,234,0.12)",
      sheen: "rgba(255,255,255,0.10)",
    };
  }
  return {
    card: "#121216",
    base: "rgba(255,255,255,0.08)",
    strong: "rgba(255,255,255,0.13)",
    tint: "rgba(139,92,246,0.16)",
    sheen: "rgba(255,255,255,0.10)",
  };
}

export type SkiaSurfaceDecision =
  | { paint: "skia" }
  | { paint: "fallback"; reason: "reduced-motion" | "skia-unavailable" | "unmeasured" };

/**
 * One decision for every Skia surface: paint with Skia only when the module
 * loaded, the surface has real measured size, and motion is allowed.
 * Reduced motion keeps the existing static/pulse fallback (which is already
 * reduce-motion safe) instead of initialising Skia for a frozen canvas.
 */
export function decideSkiaSurface(input: {
  skiaLoaded: boolean;
  reducedMotion: boolean;
  width: number;
  height: number;
}): SkiaSurfaceDecision {
  if (input.reducedMotion) return { paint: "fallback", reason: "reduced-motion" };
  if (!input.skiaLoaded) return { paint: "fallback", reason: "skia-unavailable" };
  if (!(input.width > 0) || !(input.height > 0) || !Number.isFinite(input.width) || !Number.isFinite(input.height)) {
    return { paint: "fallback", reason: "unmeasured" };
  }
  return { paint: "skia" };
}

/**
 * The sheen band for a shimmer sweep: a soft-edged band ~45% of the surface
 * width whose centre travels from just off the left edge to just off the
 * right over progress 0→1. Returns gradient endpoints for a horizontal
 * LinearGradient with stops [transparent, sheen, transparent].
 */
export function shimmerBand(progress: number, width: number): { startX: number; endX: number } {
  "worklet";
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const w = Math.max(0, Number.isFinite(width) ? width : 0);
  const band = w * 0.45;
  const centre = -band / 2 + p * (w + band);
  return { startX: centre - band / 2, endX: centre + band / 2 };
}

const TEXT_WIDTHS = [0.94, 0.81, 0.68, 0.88, 0.57];

/**
 * Feed-card skeleton shapes for `count` cards at a measured content width,
 * mirroring FeedCardSkeleton's layout (pad 14, avatar 44, text lines,
 * action row, media card second) so the Skia canvas and the pulse fallback
 * occupy identical geometry. One canvas paints every card: the win over the
 * pulse is a single GPU surface + one shared sweep, not a canvas per box.
 */
export function feedSkeletonShapes(count: number, width: number): { height: number; shapes: SkeletonShape[] } {
  const cards = Math.max(0, Math.floor(count));
  const inner = Math.max(0, width - 28);
  const shapes: SkeletonShape[] = [];
  let y = 0;
  for (let i = 0; i < cards; i += 1) {
    const media = i === 1;
    const cardHeight = media ? 322 : 162;
    shapes.push({ x: 0, y, width, height: cardHeight, radius: 20, tone: "card" });
    shapes.push({ x: 14, y: y + 14, width: 44, height: 44, radius: 22, tone: "tint" });
    const textX = 14 + 44;
    const textW = Math.max(0, inner - 44);
    shapes.push({ x: textX, y: y + 22.5, width: textW * 0.52, height: 13, radius: 6.5, tone: "strong" });
    shapes.push({ x: textX, y: y + 39.5, width: textW * 0.3, height: 10, radius: 5, tone: "base" });
    const lines = media ? 2 : 3;
    for (let line = 0; line < lines; line += 1) {
      shapes.push({
        x: 14,
        y: y + 70 + line * 20,
        width: inner * TEXT_WIDTHS[line % TEXT_WIDTHS.length],
        height: 12,
        radius: 6,
        tone: "base",
      });
    }
    let actionY = y + 70 + lines * 20 - 8 + 12;
    if (media) {
      shapes.push({ x: 14, y: y + 114, width: inner, height: 168, radius: 16, tone: "base" });
      actionY = y + 294;
    }
    for (let a = 0; a < 3; a += 1) {
      shapes.push({ x: 14 + a * 60, y: actionY, width: 34, height: 14, radius: 7, tone: "base" });
    }
    shapes.push({ x: Math.max(14, width - 14 - 20), y: actionY, width: 20, height: 14, radius: 7, tone: "base" });
    y += cardHeight + 12;
  }
  return { height: cards === 0 ? 0 : y - 12, shapes };
}

/**
 * Chat-list skeleton shapes for `count` inbox rows at a measured content
 * width, mirroring ChatListSkeleton (avatar 52, name/time row, preview,
 * occasional unread badge). One canvas for the whole list.
 */
export function chatListSkeletonShapes(count: number, width: number): { height: number; shapes: SkeletonShape[] } {
  const rows = Math.max(0, Math.floor(count));
  const shapes: SkeletonShape[] = [];
  const rowHeight = 72;
  for (let i = 0; i < rows; i += 1) {
    const y = i * (rowHeight + 6);
    shapes.push({ x: 0, y: y + 10, width: 52, height: 52, radius: 26, tone: "tint" });
    const textX = 64;
    const textW = Math.max(0, width - textX);
    shapes.push({ x: textX, y: y + 22, width: textW * 0.46, height: 13, radius: 6.5, tone: "strong" });
    shapes.push({ x: Math.max(textX, width - 30), y: y + 24, width: 30, height: 9, radius: 4.5, tone: "base" });
    shapes.push({
      x: textX,
      y: y + 39,
      width: textW * (i % 3 === 0 ? 0.78 : 0.62),
      height: 11,
      radius: 5.5,
      tone: "base",
    });
    if (i % 4 === 1) {
      shapes.push({ x: Math.max(textX, width - 20), y: y + 26, width: 20, height: 20, radius: 10, tone: "tint" });
    }
  }
  return { height: rows === 0 ? 0 : rows * rowHeight + (rows - 1) * 6, shapes };
}

/**
 * Resamples an arbitrary-length peak array to exactly `bars` values by
 * averaging (moved from components/Waveform.tsx so the SVG fallback and the
 * Skia painter draw the identical envelope). A 5-minute note at 10
 * samples/sec holds 3000 peaks; stepping through them would draw a sample
 * of the audio rather than its shape.
 */
export function normalizePeaks(peaks: number[], bars: number): number[] {
  const count = Math.max(1, Math.floor(Number.isFinite(bars) ? bars : 34));
  if (peaks.length === 0) return new Array(count).fill(12);
  if (peaks.length === count) return peaks;
  const output: number[] = [];
  const step = peaks.length / count;
  for (let index = 0; index < count; index += 1) {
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

export interface WaveBarRect {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  played: boolean;
}

/** Playback waveform bar rects: 2.5-wide bars on a 4.5 pitch, as today. */
export function waveformBarRects(
  peaks: number[],
  bars: number,
  height: number,
  progress: number
): { width: number; rects: WaveBarRect[] } {
  const count = Math.max(1, Math.min(80, Math.floor(Number.isFinite(bars) ? bars : 34)));
  const samples = normalizePeaks(peaks, count);
  const playedUpTo = Math.floor(Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0)) * count);
  const rects = samples.map((sample, index) => {
    const amplitude = Number.isFinite(sample) ? Math.max(0, Math.min(100, sample)) : 0;
    const barHeight = Math.max(3, (amplitude / 100) * height);
    return {
      x: index * 4.5,
      y: (height - barHeight) / 2,
      width: 2.5,
      height: barHeight,
      radius: 1.25,
      played: index <= playedUpTo,
    };
  });
  return { width: count * 4.5 - 2, rects };
}

/**
 * Live (recording) bar height for one bar — the exact envelope the animated
 * -view LiveWaveform used, as a pure function so the Skia painter can run it
 * inside a UI-thread derived value with no per-frame JS.
 */
export function liveWaveBarHeight(input: {
  index: number;
  bars: number;
  height: number;
  phase: number;
  metering: number;
  active: boolean;
}): { height: number; opacity: number } {
  "worklet";
  const wave = (Math.sin((input.phase + input.index / Math.max(1, input.bars)) * Math.PI * 2) + 1) / 2;
  const envelope = input.active ? 0.12 + input.metering * (0.42 + wave * 0.76) : 0.16;
  return {
    height: Math.max(3, Math.min(input.height, input.height * envelope)),
    opacity: input.active ? 0.76 + wave * 0.24 : 0.72,
  };
}
