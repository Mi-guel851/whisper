/** One bounded, static timeline rendition. The route validates the original
 * asset's ownership and the post's visibility before calling this helper. */
export const FEED_PHOTO_TRANSFORM = "pg_1,c_fill,w_960,h_640,q_auto:good,f_webp";
export const GRID_PHOTO_TRANSFORM = "pg_1,c_fill,w_320,h_320,q_auto:eco,f_webp";
export function feedPhotoThumbnailUrl(original: string, variant: "feed" | "grid" = "feed"): string | null {
  try {
    const url = new URL(original);
    if (url.protocol !== "https:" || url.hostname !== "res.cloudinary.com" || url.port || url.username || url.password || url.search || url.hash) return null;
    // Restrict this path to versioned original delivery URLs. Unrecognised
    // legacy/transformed addresses keep their existing reader, never a guess.
    const match = /^\/([a-z0-9_-]+)\/image\/upload\/(v\d+\/.+)$/i.exec(url.pathname);
    if (!match) return null;
    return `${url.origin}/${match[1]}/image/upload/${variant === "grid" ? GRID_PHOTO_TRANSFORM : FEED_PHOTO_TRANSFORM}/${match[2]}`;
  } catch { return null; }
}
