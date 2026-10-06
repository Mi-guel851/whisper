/**
 * CACHE HYGIENE — the pure half.
 *
 * The app writes scratch files into `FileSystem.cacheDirectory` (shared with
 * every library on the device) and, before this, nothing ever removed them:
 * a photo pulled out of a notification, a view-once image, a sticker being
 * installed and a share card waiting to be exported all stayed on disk for the
 * life of the install. On a phone that has been used for months that is a real
 * amount of storage, and the OS only reclaims a cache under pressure — which is
 * exactly the moment the app is about to need it most.
 *
 * WHAT MAY BE SWEPT, AND WHAT MAY NOT
 *
 * Only files this app created, recognised by the prefixes it writes. The cache
 * directory is not ours to clean: Metro, expo-image, the WebView and every
 * native library keep their own state there, and deleting a file this app
 * cannot account for is how one ends up debugging a cache corruption.
 *
 * The decision is pure so it can be tested without a device — the IO half lives
 * in `lib/cacheSweep.ts`.
 */

/**
 * Every prefix `whisper-native` writes into the cache directory. Kept as the
 * full literal list of what the app actually creates, so adding a new scratch
 * file type is a deliberate act rather than a silent leak:
 *
 *   whisper-image-<id>.jpg        a photo saved from a notification
 *   whisper-photo-<ts>.jpg        a share card rendered for export
 *   whisper-sticker-<ts>-<r>.tmp  a user sticker being installed
 *   sticker-<ts>.<ext>            a sticker materialised for sending
 *   viewonce-<ts>-<r>.<ext>       a view-once image decoded for the viewer
 */
export const SCRATCH_PREFIXES = [
  "whisper-image-",
  "whisper-photo-",
  "whisper-sticker-",
  "sticker-",
  "viewonce-",
] as const;

/**
 * How long a scratch file may sit before it is swept.
 *
 * Seven days is deliberately far longer than any file here needs to live: every
 * one of them is consumed within a single interaction (a share, a send, a
 * viewer session), so the window only exists to make an interrupted upload or a
 * killed app harmless. Storage is reclaimed on the next launch, never in the
 * middle of the interaction that needs the file.
 */
export const SCRATCH_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** True when a cache-directory entry was created by this app. */
export function isOwnScratchFile(name: string): boolean {
  return SCRATCH_PREFIXES.some((prefix) => name.startsWith(prefix));
}

/**
 * True when a file this app created is old enough to delete.
 *
 * `modificationTimeMs` is required rather than derived: an unreadable or
 * missing timestamp must leave the file alone, so the caller passes `null` for
 * "unknown" and gets `false`.
 */
export function isExpiredScratch(
  name: string,
  modificationTimeMs: number | null | undefined,
  now: number,
  maxAgeMs: number = SCRATCH_MAX_AGE_MS
): boolean {
  if (!isOwnScratchFile(name)) return false;
  if (typeof modificationTimeMs !== "number" || !Number.isFinite(modificationTimeMs)) return false;
  return now - modificationTimeMs > maxAgeMs;
}

/**
 * How long after launch the first sweep may run.
 *
 * LAUNCH TRIAGE: after-idle work, not must-before-first-screen. It is disk IO
 * over a directory that can hold hundreds of entries, it has no user waiting on
 * it, and the files it removes are days old — so it must never delay a frame.
 * The app's splash floor is seconds long; this lands well inside it, once.
 */
export const FIRST_SWEEP_MS = 4_000;
