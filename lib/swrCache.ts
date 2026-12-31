"use client";

/**
 * Standard stale-while-revalidate session cache — one implementation for
 * every surface, web (native mirrors the same TTL classes in
 * whisper-native/lib/freshness.ts).
 *
 * Why: pages unmount on navigate-away (Next has no keep-alive), so
 * without a session cache every leave-and-return replays the full cold
 * load against Supabase. At scale that is pure repeat-read load on the
 * database for data that changed seconds ago at most. This cache cuts
 * repeat reads; it does not replace pooling/indexes/load testing.
 *
 * Contract (industry SWR):
 * - seed synchronously from cache on first render → instant paint, no
 *   skeleton flash on revisit;
 * - entry younger than its TTL → skip the network entirely;
 * - older entry → paint stale, revalidate silently in background,
 *   deduped per key (single-flight), swap in place;
 * - failed revalidation never evicts painted data;
 * - mutations/realtime write-through (`writeSwr`) or `invalidateSwr`;
 * - keys carry the account id (`swrKey(accountId, ...)`) and the whole
 *   cache is dropped on account switch (`clearSwrCache`), so private
 *   data can never paint across accounts;
 * - bounded: LRU eviction past MAX_ENTRIES, entries older than
 *   HARD_EXPIRE_MS are treated as absent (cold load, skeleton once).
 *
 * In-memory only. Nothing private is persisted to storage; a full page
 * reload starts cold, which is correct.
 *
 * Never cache: auth decisions, money/security verdicts (coin balance
 * display may cache; purchase/credit is always server-verified),
 * one-time codes, or anything another account must not see.
 */

/** TTL classes by data volatility (ms). */
export const SWR_TTL = {
  /** Badges, presence, active-friends: changes constantly. */
  volatile: 10_000,
  /** Whispers/alerts lists, inbox rows, friends, notifications. */
  list: 20_000,
  /** Profile, dashboard, discover, feed first page, post detail. */
  page: 30_000,
  /** Settings, coin packs/balance display, search suggestions. */
  slow: 60_000,
  /** Static-ish: help content, country lists, feature flags copy. */
  static: 5 * 60_000,
} as const;

export type SwrTtlClass = keyof typeof SWR_TTL;

const MAX_ENTRIES = 200;
const HARD_EXPIRE_MS = 10 * 60_000;

type Entry<T> = { value: T; at: number };

const entries = new Map<string, Entry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();
let scopedAccount: string | null = null;

/** Account-scoped key. `null` account = public/guest data only. */
export function swrKey(accountId: string | null, ...parts: (string | number)[]): string {
  return [accountId ?? "guest", ...parts].join(":");
}

/**
 * Bind the cache to an account. Switching accounts (or signing out)
 * drops every entry and in-flight marker, so nothing private can paint
 * for the next account. Safe to call on every mount.
 */
export function bindSwrAccount(accountId: string | null): void {
  if (scopedAccount === accountId) return;
  scopedAccount = accountId;
  entries.clear();
  inflight.clear();
}

export function clearSwrCache(): void {
  entries.clear();
  inflight.clear();
  scopedAccount = null;
}

export function peekSwr<T>(key: string): Entry<T> | null {
  const entry = entries.get(key) as Entry<T> | undefined;
  if (!entry) return null;
  if (Date.now() - entry.at > HARD_EXPIRE_MS) {
    entries.delete(key);
    return null;
  }
  // LRU touch.
  entries.delete(key);
  entries.set(key, entry as Entry<unknown>);
  return entry;
}

export function writeSwr<T>(key: string, value: T): void {
  entries.delete(key);
  entries.set(key, { value, at: Date.now() });
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
}

export function swrFresh(
  entry: Entry<unknown> | null,
  ttl: SwrTtlClass | number = "page"
): boolean {
  if (!entry) return false;
  const ms = typeof ttl === "number" ? ttl : SWR_TTL[ttl];
  return Date.now() - entry.at < ms;
}

/** Drop one key, or every key under a prefix (mutation/realtime hook). */
export function invalidateSwr(keyOrPrefix: string): void {
  if (entries.delete(keyOrPrefix)) return;
  for (const key of [...entries.keys()]) {
    if (key.startsWith(keyOrPrefix)) entries.delete(key);
  }
}

/**
 * Single-flight load: concurrent callers share one promise; the result
 * is cached before resolving. A rejection leaves any painted entry
 * untouched and clears the in-flight marker so a later retry can run.
 */
export function revalidateSwr<T>(key: string, load: () => Promise<T>): Promise<T> {
  const pending = inflight.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const run = load()
    .then((value) => {
      writeSwr(key, value);
      return value;
    })
    .finally(() => {
      if (inflight.get(key) === run) inflight.delete(key);
    });
  inflight.set(key, run);
  return run;
}

/**
 * The one-call surface pattern:
 *   const { value, revalidating } = await swrLoad(key, "page", load)
 * Fresh → cached value, zero network. Stale/absent → loads (deduped).
 * Callers that paint first should `peekSwr` synchronously, render, then
 * call this only when `!swrFresh(entry, ttl)`.
 */
export async function swrLoad<T>(
  key: string,
  ttl: SwrTtlClass | number,
  load: () => Promise<T>
): Promise<{ value: T; fromCache: boolean }> {
  const entry = peekSwr<T>(key);
  if (entry && swrFresh(entry, ttl)) return { value: entry.value, fromCache: true };
  const value = await revalidateSwr(key, load);
  return { value, fromCache: false };
}
