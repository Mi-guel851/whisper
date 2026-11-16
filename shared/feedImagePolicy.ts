/** Consistent upload budget for static timeline photos, before network upload. */
export const FEED_IMAGE_MAX_EDGE = 1280;
export const FEED_IMAGE_MAX_BYTES = 768 * 1024;
export const FEED_IMAGE_QUALITY = 0.76;
export const FEED_IMAGE_ATTEMPTS = [
  { edge: FEED_IMAGE_MAX_EDGE, quality: FEED_IMAGE_QUALITY },
  { edge: FEED_IMAGE_MAX_EDGE, quality: 0.62 },
  { edge: 960, quality: 0.62 },
  { edge: 720, quality: 0.58 },
] as const;
export function fitImage(width: number, height: number, edge: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new Error("Invalid image dimensions");
  const scale = Math.min(1, edge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
