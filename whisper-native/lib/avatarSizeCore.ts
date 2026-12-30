/**
 * One canonical pixel size for a generated face (phase 4).
 *
 * Bucketing by drawn size (128/192/288/384 + a 160 legacy default)
 * minted up to five URLs — five downloads, five cache entries — for the
 * same DiceBear face as it moved between timeline, inbox, profile and
 * call surfaces. 256px covers the largest drawn size (94dp profile
 * header at ~2.7x) and every smaller surface decodes display-sized via
 * expo-image `allowDownscaling` (TimelineImage/LoadingImage), so the
 * single cache entry costs no extra bitmap memory in a row.
 *
 * Pure and import-free so Node tests can load it directly.
 */
export const CANONICAL_AVATAR_PIXELS = 256;

export function generatedAvatarPixelSize(_sizeDp?: number): number {
  return CANONICAL_AVATAR_PIXELS;
}
