/** HD preserves available detail; it cannot invent pixels in a small image. */
export function canUseHD(width: number | null | undefined, height: number | null | undefined): boolean {
  return Number.isFinite(width) && Number.isFinite(height) && (width ?? 0) > 0 && (height ?? 0) > 0 && Math.max(width!, height!) > 1280;
}
