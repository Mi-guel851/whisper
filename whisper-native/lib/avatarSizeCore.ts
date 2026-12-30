/**
 * The pixel size to request for a generated face drawn at `sizeDp`, bucketed
 * so a timeline of 34dp faces shares one cache entry instead of minting a
 * URL per exact size. ~3x the drawn size covers high-density screens; the
 * old flat 160px was ~4.7x a timeline face (downloaded and decoded per row)
 * yet still soft on a 94dp profile header. No size keeps the legacy 160
 * for callers that do not know their drawn size (call surface, local sync).
 *
 * Pure and import-free so Node tests can load it directly.
 */
export function generatedAvatarPixelSize(sizeDp?: number): number {
  if (!sizeDp || !Number.isFinite(sizeDp) || sizeDp <= 0) return 160;
  if (sizeDp <= 44) return 128;
  if (sizeDp <= 64) return 192;
  if (sizeDp <= 96) return 288;
  return 384;
}
