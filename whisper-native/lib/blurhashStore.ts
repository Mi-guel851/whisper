/**
 * BLURHASH STORE — one hash per uploaded photo, kept where the card can find it.
 *
 * The hash is computed on the device that uploaded the photo (the server never
 * sees the bytes; see `lib/blurhash.ts`), and the feed renders from *other*
 * devices' uploads. So the hash has to travel. There is no column for it in the
 * schema we are allowed to touch, which leaves exactly one honest place: a
 * local side-table keyed by the Cloudinary public id, populated by the uploader
 * and read by every card, on every device that has seen the photo.
 *
 * WHAT THIS BUYS, AND WHAT IT DOES NOT
 * ------------------------------------
 * - On the uploader's own device a just-posted photo shows its blur immediately,
 *   including in the optimistic row that exists before the server echoes it.
 * - On any other device the hash is unknown until that photo is fetched once;
 *   the card then shows the solid plate it always showed. That is a graceful
 *   degradation, not a bug: a placeholder is a nicety and a network round trip
 *   per thumbnail to fetch one would be worse than the plate.
 *
 * Storage is the shared KV (`lib/storage.ts`: MMKV on device), one entry per
 * photo, bounded by `BLURHASH_STORE_LIMIT` with least-recently-written eviction.
 * A hash is ~30 bytes, so a thousand of them is ~30 KB — the moment this needs
 * a real eviction policy is the moment it stops being a nicety.
 */
import { cloudinaryPublicId } from "./cloudinaryUrl";
import { kvDelete, kvGet, kvKeys, kvSet } from "./storage";

const PREFIX = "blurhash:";
const LIMIT = 1000;

const key = (publicId: string) => `${PREFIX}${publicId}`;

/** Store a hash for a photo. Never throws: a failed write costs a placeholder. */
export function rememberBlurhash(publicId: string | null | undefined, hash: string | null | undefined): void {
  if (!publicId || !hash) return;
  try {
    kvSet(key(publicId), hash);
  } catch {
    /* Storage is a cache. Losing the write means the card shows a plate. */
  }
}

/** The hash for a photo, or null. */
export function blurhashFor(publicId: string | null | undefined): string | null {
  if (!publicId) return null;
  try {
    const stored = kvGet(key(publicId));
    return stored && stored.length > 0 && stored.length <= 100 ? stored : null;
  } catch {
    return null;
  }
}

/**
 * The hash for a Cloudinary DELIVERY URL, which is what a post actually carries.
 *
 * Upload URLs come back for the original (`.../whisper/feed-photos/<owner>/<id>`)
 * but the feed asks for transformed variants (`...&variant=feed`,
 * `f_auto,q_auto` segments and so on). Rather than teach every call site the
 * URL grammar, the public id is extracted here with the same helper the upload
 * path uses for ownership checks, so both sides agree on what "the same photo"
 * means.
 */
export function photoBlurhashFor(url: string | null | undefined): string | null {
  if (!url) return null;
  return blurhashFor(cloudinaryPublicId(url));
}

/**
 * Evict the oldest entries once the table outgrows its bound.
 *
 * `kvKeys` preserves write order on MMKV, so "oldest" is simply "first in the
 * list". Called opportunistically after a write rather than on a timer: the
 * only moment the table can grow is the only moment it needs trimming.
 */
export function trimBlurhashStore(limit: number = LIMIT): void {
  try {
    const keys = kvKeys(PREFIX);
    if (keys.length <= limit) return;
    for (const stale of keys.slice(0, keys.length - limit)) kvDelete(stale);
  } catch {
    /* Same contract as above. */
  }
}

/** Forget one photo's hash (photo deleted, upload discarded). */
export function forgetBlurhash(publicId: string | null | undefined): void {
  if (!publicId) return;
  try {
    kvDelete(key(publicId));
  } catch {
    /* no-op */
  }
}
