/** Keep one list/header instance when switching between timeline and media.
 * FlashList's numColumns requires a remount when it changes, so group media
 * cells inside ordinary rows instead. */
export function profileListRows<T extends { key: string }>(rows: T[], media: boolean): Array<T & { mediaCells?: T[] }> {
  if (!media) return rows;
  const grouped: Array<T & { mediaCells: T[] }> = [];
  for (let i = 0; i < rows.length; i += 3) {
    const mediaCells = rows.slice(i, i + 3);
    grouped.push({ ...mediaCells[0], key: `media:${mediaCells.map(cell => cell.key).join(":")}`, mediaCells });
  }
  return grouped;
}

/** How long a completed (or in-flight) engagement sync for one exact id-set
 * stays fresh. Switching away and back inside the window must not refetch
 * like/repost/save state the screen already holds; realtime events and the
 * viewer's own taps bypass the gate explicitly. Matches the profile's 15s
 * focus-revalidation window. */
export const PROFILE_SYNC_TTL_MS = 15_000;

/** Bounded first screenful of media-grid thumbnails worth warming before the
 * Media tab is opened: six rows of three. Prefetching the whole page would
 * spend the radio and the decode budget on cells nobody may scroll to. */
export const PROFILE_MEDIA_PREFETCH_LIMIT = 18;

/** Order-independent identity for a set of post ids, so the same rows reached
 * through a different tab (or a reorder) dedupe to one sync. */
export function profileSyncKey(ids: readonly string[]): string {
  return [...new Set(ids)].sort().join("|");
}

/**
 * One sync per id-set per TTL. `claim` returns true (and stamps the set) when
 * the caller should run; a second claim for the same set inside the TTL —
 * including one made while the first is still in flight — returns false.
 * `release` forgets a set whose sync failed, so the next switch can retry
 * instead of waiting out the window on stale state.
 */
export function createProfileSyncGate(ttlMs: number = PROFILE_SYNC_TTL_MS) {
  const stamps = new Map<string, number>();
  return {
    claim(key: string, now: number = Date.now()): boolean {
      if (!key) return false;
      const at = stamps.get(key);
      if (at !== undefined && now - at < ttlMs) return false;
      /* Bounded: a long-lived profile can sync many distinct pages; the gate
         only needs to remember recent sets. */
      if (stamps.size > 32) stamps.clear();
      stamps.set(key, now);
      return true;
    },
    release(key: string): void {
      stamps.delete(key);
    },
    clear(): void {
      stamps.clear();
    },
  };
}

export type ProfileSyncGate = ReturnType<typeof createProfileSyncGate>;

/**
 * Merge `updates` into a per-post record, returning `current` itself when
 * nothing actually changes. Sync completions that confirm what the rows
 * already show must not hand React a fresh map: a new identity re-renders
 * every mounted row (and the header element that shares the render) for a
 * no-op. Keys absent from `updates` are preserved — a sync for one tab's
 * rows never erases state learned on another tab.
 */
export function mergeProfileRecord<T>(current: Record<string, T>, updates: Record<string, T>): Record<string, T> {
  let next: Record<string, T> | null = null;
  for (const [id, value] of Object.entries(updates)) {
    if (current[id] !== value) {
      if (!next) next = { ...current };
      next[id] = value;
    }
  }
  return next ?? current;
}

/** The bounded, de-duplicated http(s) URLs worth warming for the media grid.
 * Data-URI previews are already on device and never enter the prefetch. */
export function mediaPrefetchUrls(urls: readonly (string | null | undefined)[], limit: number = PROFILE_MEDIA_PREFETCH_LIMIT): string[] {
  const warm: string[] = [];
  const seen = new Set<string>();
  for (const url of urls) {
    if (warm.length >= limit) break;
    if (!url || !/^https?:\/\//.test(url) || seen.has(url)) continue;
    seen.add(url);
    warm.push(url);
  }
  return warm;
}
