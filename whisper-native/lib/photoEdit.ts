/**
 * Pure geometry and policy for the chat photo editor: centred aspect
 * crops and the two upload quality tiers. Kept free of native calls so
 * the maths is unit-testable; the editor component and the send path
 * (lib/dms) both consume these definitions.
 */

export type CropRect = { originX: number; originY: number; width: number; height: number };

export const ASPECT_PRESETS: readonly { id: string; label: string; ratio: number | null }[] = [
  { id: "original", label: "Original", ratio: null },
  { id: "square", label: "1:1", ratio: 1 },
  { id: "portrait45", label: "4:5", ratio: 4 / 5 },
  { id: "story", label: "9:16", ratio: 9 / 16 },
  { id: "wide", label: "16:9", ratio: 16 / 9 },
];

/**
 * The largest centred rect of aspect `ratio` (width / height) inside a
 * `width` x `height` image. Returns null when no crop is needed (ratio
 * null) or the source already matches within a pixel.
 */
export function computeCropRect(width: number, height: number, ratio: number | null): CropRect | null {
  if (!ratio || width <= 0 || height <= 0) return null;
  const sourceRatio = width / height;
  if (Math.abs(sourceRatio - ratio) < 0.01) return null;
  if (sourceRatio > ratio) {
    // Too wide: shave the sides.
    const cropWidth = Math.round(height * ratio);
    return { originX: Math.round((width - cropWidth) / 2), originY: 0, width: cropWidth, height };
  }
  const cropHeight = Math.round(width / ratio);
  return { originX: 0, originY: Math.round((height - cropHeight) / 2), width, height: cropHeight };
}

export type PhotoQuality = "standard" | "hd";

/**
 * The upload tiers the editor's HD toggle chooses between, consumed by
 * sendPhotoMessage so the toggle changes real bytes, not a badge:
 * standard is the fast view-once tier the chat has always used; HD keeps
 * up to 2048px at a gentler compression for senders who want the detail.
 */
export const QUALITY_PROFILES: Record<PhotoQuality, { maxWidth: number; compress: number; label: string }> = {
  standard: { maxWidth: 1280, compress: 0.65, label: "Standard" },
  hd: { maxWidth: 2048, compress: 0.88, label: "HD" },
};

/** Polyline path for the drawing layer: points -> an SVG `d` string. */
export function pointsToPath(points: readonly { x: number; y: number }[]): string {
  if (points.length === 0) return "";
  const [first, ...rest] = points;
  return `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}` + rest.map((point) => ` L ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join("");
}
