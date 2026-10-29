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

/**
 * FREE CROP — "crop it how I want", not just the centred presets.
 *
 * The editor shows the whole image `contain`-fitted in the canvas and lets the
 * reader pinch-zoom (scale `k` about the canvas centre) and pan (`tx`, `ty`).
 * What ships is exactly what the canvas window shows of the image: the
 * intersection of the window and the transformed image rect, mapped back to
 * source pixels. Pure, so the mapping is unit-tested and the component only
 * measures and animates.
 *
 * Returns null when there is nothing to crop — the whole image already fits
 * the window (Apply at rest is a no-op, never a surprise), or the pan threw
 * the image off-screen.
 */
export type FreeCropInput = {
  /** The canvas window, in points (the editor's onLayout). */
  canvasW: number;
  canvasH: number;
  /** The current base image, in source pixels. */
  imageW: number;
  imageH: number;
  /** Pinch scale about the canvas centre (1 = at rest). */
  scale: number;
  /** Pan translation, in canvas points. */
  tx: number;
  ty: number;
};

export function computeFreeCropRect(input: FreeCropInput): CropRect | null {
  const { canvasW: cw, canvasH: ch, imageW: iw, imageH: ih } = input;
  if (!(cw > 0 && ch > 0 && iw > 0 && ih > 0)) return null;
  const s0 = Math.min(cw / iw, ch / ih); // contain fit, at rest
  const k = Number.isFinite(input.scale) && input.scale > 0 ? input.scale : 1;
  const dw = iw * s0 * k;
  const dh = ih * s0 * k;
  const cx = cw / 2 + (Number.isFinite(input.tx) ? input.tx : 0);
  const cy = ch / 2 + (Number.isFinite(input.ty) ? input.ty : 0);

  // What the canvas window shows of the image, in canvas points.
  const ix0 = Math.max(0, cx - dw / 2);
  const ix1 = Math.min(cw, cx + dw / 2);
  const iy0 = Math.max(0, cy - dh / 2);
  const iy1 = Math.min(ch, cy + dh / 2);
  if (ix1 - ix0 < 8 || iy1 - iy0 < 8) return null; // thrown off-screen

  // Canvas points -> source pixels.
  const u = 1 / (s0 * k);
  let x = (ix0 - cx) * u + iw / 2;
  let y = (iy0 - cy) * u + ih / 2;
  let w = (ix1 - ix0) * u;
  let h = (iy1 - iy0) * u;
  w = Math.min(w, iw);
  h = Math.min(h, ih);
  x = Math.min(Math.max(x, 0), iw - w);
  y = Math.min(Math.max(y, 0), ih - h);

  const rect: CropRect = {
    originX: Math.round(x),
    originY: Math.round(y),
    width: Math.max(1, Math.round(w)),
    height: Math.max(1, Math.round(h)),
  };
  if (rect.originX <= 1 && rect.originY <= 1 && rect.width >= iw - 2 && rect.height >= ih - 2) {
    return null; // the window already shows the whole image
  }
  return rect;
}

/** How far a pan may throw the image, so Apply always has pixels to crop:
 *  at least this many canvas points of the image stay in the window. */
export const FREE_CROP_MIN_VISIBLE = 40;

/** The pan clamp for one axis: `span` is the image's on-screen size (dw*k or
 *  dh*k), `window` the canvas size. Keeps ≥ FREE_CROP_MIN_VISIBLE points of
 *  the image inside the window on that axis. */
export function clampFreeCropPan(translation: number, span: number, window: number): number {
  "worklet"; // Called synchronously by a Reanimated UI-thread gesture.
  const limit = Math.max(0, (window + span) / 2 - FREE_CROP_MIN_VISIBLE);
  return Math.min(Math.max(translation, -limit), limit);
}

/**
 * THE NATIVE-CALL GUARD — why a crop rect is clamped one more time here.
 *
 * `computeFreeCropRect` clamps in float space and rounds at the end, which
 * can still land `originX + width` one pixel past the bitmap edge (the round
 * of the origin and the round of the span disagree). `Bitmap.createBitmap`
 * answers an out-of-bounds rect with an exception on the native side, and
 * depending on the manipulator build that is a rejected promise at best and
 * a process abort at worst — "Unfortunately Whisper has stopped" the moment
 * Apply is tapped. This is the last checkpoint before the native call: any
 * rect that reaches `manipulateAsync` is integral, at least 1×1, and fully
 * inside the image. Pure, so it is unit-tested without a bitmap.
 */
export function clampCropRect(rect: CropRect, imageW: number, imageH: number): CropRect | null {
  if (!(imageW >= 1 && imageH >= 1)) return null;
  const originX = Math.max(0, Math.min(Math.round(rect.originX), Math.floor(imageW) - 1));
  const originY = Math.max(0, Math.min(Math.round(rect.originY), Math.floor(imageH) - 1));
  const width = Math.max(1, Math.min(Math.round(rect.width), Math.floor(imageW) - originX));
  const height = Math.max(1, Math.min(Math.round(rect.height), Math.floor(imageH) - originY));
  if (!(Number.isFinite(originX) && Number.isFinite(originY) && Number.isFinite(width) && Number.isFinite(height))) {
    return null;
  }
  return { originX, originY, width, height };
}
