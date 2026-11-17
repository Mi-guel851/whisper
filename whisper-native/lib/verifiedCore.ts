/**
 * VERIFICATION STATE — the pure half.
 *
 * THE DEFECT THIS EXISTS FOR
 *
 * Eight screens each asked `verified_author_ids` for themselves, kept the
 * answer in their own `useState`, and started from `false`. Opening a chat ran
 * `setOtherVerified(false)` and then awaited a round trip, so the badge the
 * header had just been showing disappeared and came back: the "verified badge
 * appears only after the database loads" report. The same author's badge could
 * be true in the inbox and false in the conversation, a screen with twenty
 * verified people made one request per screen rather than one for the set, and
 * nothing was remembered between visits.
 *
 * The server is, and stays, the only authority: `verified_author_ids` is a
 * SECURITY DEFINER function over `profiles.is_verified` plus a live
 * `verification_expires_at`. It returns ONLY the ids that are verified, and it
 * silently caps its input at 200 rows. Both facts shape everything below:
 *
 *   - a returned id is verified until it goes stale;
 *   - an id that was asked about and NOT returned is unverified — but only
 *     when the request itself succeeded. A failed request teaches nothing, so
 *     it must never be recorded as "not verified" (learned the hard way in
 *     `lib/account.ts`, which keeps `null` rather than guessing);
 *   - a long list is chunked at 200, because a silently truncated answer would
 *     mark the tail of a follower list unverified.
 *
 * No React, no Supabase, no network here — this is the part that can be tested
 * in node. `lib/verified.ts` binds it to both.
 */

/** How long a server answer is trusted before the id is asked about again. */
export const VERIFIED_TTL_MS = 10 * 60_000;

/** `verified_author_ids` truncates its input at 200 (`limit 200`). */
export const VERIFIED_BATCH_LIMIT = 200;

type Entry = { verified: boolean; at: number };

export type VerifiedCache = ReturnType<typeof createVerifiedCache>;

/**
 * A small positive/negative cache with an age.
 *
 * `read` is synchronous and is what a render calls; `null` means "we do not
 * know", which every caller must render as *no badge* rather than as
 * "unverified" — an unknown person is not a liar, they are simply unknown.
 */
export const VERIFIED_CACHE_LIMIT = 4096;
/** Keep active UI records pinned; evict only history, in bounded passes. */
export function trimVerifiedEntries<T>(entries: Map<string, T>, limit: number, retained: (id: string) => boolean = () => false, evict?: (id: string) => void) {
  let remaining = entries.size;
  while (entries.size > limit && remaining-- > 0) {
    const [id, value] = entries.entries().next().value!;
    entries.delete(id);
    if (retained(id)) entries.set(id, value);
    else evict?.(id);
  }
}
export function createVerifiedCache(ttlMs: number = VERIFIED_TTL_MS, limit = VERIFIED_CACHE_LIMIT, retained: (id: string) => boolean = () => false) {
  const entries = new Map<string, Entry>();

  const trim = () => trimVerifiedEntries(entries, Math.max(1, limit), retained);
  const isFresh = (entry: Entry, now: number) => now - entry.at < ttlMs;

  return {
    /** The known answer for one id, or `null` when unknown or stale. */
    read(id: string | null | undefined, now: number = Date.now()): boolean | null {
      if (!id) return null;
      const entry = entries.get(id);
      if (!entry) return null;
      return isFresh(entry, now) ? entry.verified : null;
    },

    /**
     * The last answer we were given for this id, however old.
     *
     * DISPLAY uses this, freshness checks do not. A badge must not vanish
     * because a long-lived screen crossed the TTL — that would be a new kind
     * of flicker (the tick disappearing ten minutes into a conversation). A
     * stale answer is still a server answer; it is re-asked in the background
     * and corrected, never blanked. Staleness still matters where it belongs:
     * `idsNeedingVerification` refreshes on it.
     */
    readStale(id: string | null | undefined): boolean | null {
      if (!id) return null;
      const entry = entries.get(id);
      return entry ? entry.verified : null;
    },

    /** Every id currently known to be verified and fresh. */
    positives(now: number = Date.now()): Set<string> {
      const out = new Set<string>();
      for (const [id, entry] of entries) if (entry.verified && isFresh(entry, now)) out.add(id);
      return out;
    },

    /**
     * Records one server answer. Returns whether anything actually changed, so
     * subscribers are not woken for a no-op refresh.
     */
    apply(requested: readonly string[], verified: ReadonlySet<string>, now: number = Date.now()): boolean {
      let changed = false;
      for (const id of new Set(requested)) {
        if (!id) continue;
        const next = verified.has(id);
        const previous = entries.get(id);
        if (!previous || previous.verified !== next || !isFresh(previous, now)) changed = true;
        entries.set(id, { verified: next, at: now });
      }
      trim();
      return changed;
    },

    /** Sets one id directly (the signed-in account, after its own reconcile). */
    set(id: string, verified: boolean, now: number = Date.now()): boolean {
      const previous = entries.get(id);
      entries.set(id, { verified, at: now });
      trim();
      return !previous || previous.verified !== verified;
    },

    /** Drops one id, or the whole cache on sign-out. */
    forget(id?: string): void {
      if (id === undefined) entries.clear();
      else entries.delete(id);
    },

    trim,
    size(): number {
      return entries.size;
    },
  };
}

/**
 * The ids a request actually has to cover.
 *
 * Deduplicates, drops blanks, and keeps only ids whose answer is missing or
 * stale. This is what makes two screens opening together ask for one union
 * rather than two overlapping lists.
 */
export function idsNeedingVerification(
  ids: readonly (string | null | undefined)[],
  cache: VerifiedCache,
  now: number = Date.now()
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (cache.read(id, now) === null) out.push(id);
  }
  return out;
}

/** Splits at the RPC's own 200-id ceiling so no answer is silently truncated. */
export function chunkIds(ids: readonly string[], size: number = VERIFIED_BATCH_LIMIT): string[][] {
  const limit = Math.max(1, Math.floor(size));
  const chunks: string[][] = [];
  for (let index = 0; index < ids.length; index += limit) chunks.push(ids.slice(index, index + limit));
  return chunks;
}

/**
 * The verified ids among `ids`, as far as the cache can already answer.
 * Used for the first paint, before any request.
 */
export function knownVerifiedIds(
  ids: readonly (string | null | undefined)[],
  cache: VerifiedCache,
  now: number = Date.now()
): Set<string> {
  const out = new Set<string>();
  for (const id of ids) if (id && cache.readStale(id) === true) out.add(id);
  return out;
}
