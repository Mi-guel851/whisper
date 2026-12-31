/**
 * Small, shared freshness policy.
 *
 * Screens and stores revalidate on focus/resume. Without a minimum age, a user
 * bouncing between two tabs issues a full read on every return — the "it
 * refetches every time I come back" lag. With a hard TTL the data is stale.
 * This is the middle: a value younger than the window is used as-is; an older
 * one is revalidated in the background while it stays on screen.
 *
 * Pure and testable; no timers live here.
 */
export type Stamp = number | null | undefined;

/** True when `stampedAt` is missing, in the future, or older than `maxAgeMs`. */
export function shouldRevalidate(stampedAt: Stamp, maxAgeMs: number, now: number = Date.now()): boolean {
  if (!stampedAt || !Number.isFinite(stampedAt)) return true;
  if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) return true;
  const age = now - stampedAt;
  // A clock that moved backwards must not freeze the value forever.
  return age < 0 || age >= maxAgeMs;
}

/** Age in ms, or `Infinity` when there is no stamp. */
export function ageOf(stampedAt: Stamp, now: number = Date.now()): number {
  return stampedAt && Number.isFinite(stampedAt) ? Math.max(0, now - stampedAt) : Number.POSITIVE_INFINITY;
}

/**
 * Standard TTL classes by data volatility — mirror of web
 * lib/swrCache.ts SWR_TTL so both platforms revalidate on the same
 * schedule: fresh → zero network, stale → paint + silent revalidate.
 */
export const SWR_TTL = {
  volatile: 10_000,
  list: 20_000,
  page: 30_000,
  slow: 60_000,
  static: 5 * 60_000,
} as const;

export type SwrTtlClass = keyof typeof SWR_TTL;
