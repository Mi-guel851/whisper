/**
 * Cheap blurred profile-cover source, shared by web and native.
 *
 * A cover banner is ~140–170 dp tall and is blurred on purpose, so it needs a
 * tiny thumbnail, never the full-resolution avatar. For Cloudinary delivery we
 * ask for a 96×96 auto-format JPEG/WebP (one small decode, one native blur
 * pass at decode time — no per-frame BlurView / backdrop-filter). Non-Cloudinary
 * URLs pass through unchanged; callers still guard with `https?://`.
 */
const CLOUDINARY_UPLOAD = /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//;

export function blurredAvatarSource(url: string | null | undefined): string | null {
  if (typeof url !== "string") return null;
  const value = url.trim();
  if (!/^https?:\/\//.test(value)) return null;
  if (CLOUDINARY_UPLOAD.test(value)) {
    return value.replace("/image/upload/", "/image/upload/f_auto,q_auto,w_96,h_96,c_fill/");
  }
  return value;
}

/** Opacity of the photo over the brand gradient, tuned so controls stay legible. */
export const PROFILE_COVER_PHOTO_OPACITY = 0.62;
/** Static blur radius (dp/px) applied once, never animated. */
export const PROFILE_COVER_BLUR_RADIUS = 26;
