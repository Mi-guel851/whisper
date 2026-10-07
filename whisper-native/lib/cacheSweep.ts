import * as FileSystem from "expo-file-system/legacy";

import { FIRST_SWEEP_MS, isExpiredScratch, isOwnScratchFile, SCRATCH_MAX_AGE_MS } from "./cacheHygiene";

/**
 * CACHE HYGIENE — the IO half. See `lib/cacheHygiene.ts` for the rules and for
 * why only this app's own files are ever touched.
 *
 * Two deliberate properties:
 *
 *   • it is guarded at every level. A cache that cannot be read, a file that
 *     disappeared between listing and deleting, or a platform where the cache
 *     directory is undefined all end in "nothing happened" — hygiene must never
 *     be able to break a launch.
 *   • it deletes one file at a time and never a directory. A directory delete is
 *     a recursive delete, and the prefixes above are a promise about files, not
 *     about trees.
 */

export const CACHE_SWEEP_MAX_AGE_MS = SCRATCH_MAX_AGE_MS;

/**
 * Removes this app's expired scratch files. Returns how many were deleted.
 *
 * Exported for the same reason the outbox's flush is: the caller decides when,
 * this decides what — and it stays callable from a test or a future settings
 * action without dragging the launch path in.
 */
export async function sweepScratchFiles(now: number = Date.now()): Promise<number> {
  const directory = FileSystem.cacheDirectory;
  if (!directory || typeof FileSystem.readDirectoryAsync !== "function") return 0;

  let names: string[];
  try {
    names = await FileSystem.readDirectoryAsync(directory);
  } catch {
    return 0;
  }

  let removed = 0;
  for (const name of names) {
    /* Ask the cheap, pure question first: names that are not ours are never
       even stat'ed, so a cache holding thousands of library files costs one
       string comparison each. */
    if (!isOwnScratchFile(name)) continue;

    try {
      const uri = `${directory}${directory.endsWith("/") ? "" : "/"}${name}`;
      const info = await FileSystem.getInfoAsync(uri);
      if (!info.exists || info.isDirectory) continue;
      const modified = typeof info.modificationTime === "number" ? info.modificationTime * 1000 : null;
      if (!isExpiredScratch(name, modified, now)) continue;
      await FileSystem.deleteAsync(uri, { idempotent: true });
      removed += 1;
    } catch {
      /* One unreadable entry is not a reason to abandon the rest — and it is
         certainly not a reason to surface anything to the user. */
    }
  }
  return removed;
}

let scheduled = false;

/**
 * Schedules the one sweep that a launch gets.
 *
 * `FIRST_SWEEP_MS` after this call, nothing during the launch itself. Idempotent
 * — a second call while one is pending is a no-op, so a re-render or a
 * remount cannot stack sweeps.
 */
export function startCacheSweep(): () => void {
  if (scheduled) return () => {};
  scheduled = true;
  const timer = setTimeout(() => {
    scheduled = false;
    void sweepScratchFiles().catch(() => {});
  }, FIRST_SWEEP_MS);
  return () => {
    scheduled = false;
    clearTimeout(timer);
  };
}
