/**
 * Sync amplification caps — pure decision logic.
 *
 * No imports: tested directly (tests/sync-caps-core.test.mjs).
 *
 * One full syncPrivateData cycle is bounded per run (100-conversation page,
 * previews, unread, 300 whispers, up to 8x60 recent messages, two rolling
 * 100-id revalidations), but nothing bounded how OFTEN it ran for
 * evidence reasons: every push receipt and every unusable realtime event
 * triggered a full cycle, so a busy group / push burst amplified into
 * back-to-back full syncs on every device. These caps bound frequency
 * without losing freshness: a capped run is deferred to a single trailing
 * run, never dropped.
 */

/** Routine reasons (no new evidence): foreground bounce, resubscribe. */
export const ROUTINE_SYNC_MIN_INTERVAL_MS = 60_000;
/** Evidence reasons (push/event/background): something changed, but a burst
 *  of them is one change for sync purposes. Realtime already persisted the
 *  arrivals themselves; this cycle is catch-up. */
export const EVIDENCE_SYNC_MIN_INTERVAL_MS = 15_000;
/** Rolling revalidation windows run at most this often per account. */
export const REVALIDATE_MIN_INTERVAL_MS = 10 * 60_000;

const ROUTINE_REASONS = new Set(["foreground", "subscribed", "resume"]);
/* "background" is deliberately absent: the OS already rate-limits the
   periodic task (>=15 min) and a headless process may not live to fire a
   trailing timer, so a granted background run always syncs. */
const EVIDENCE_REASONS = new Set(["push", "event", "coalesced"]);

export type SyncDecision =
  | { run: true }
  | { run: false; retryAfterMs: number | null };

/**
 * Whether a sync for `reason` may run now, given the last successful sync
 * for the same account. Unknown/explicit reasons ("refresh", user action)
 * always run. Routine reasons are dropped when capped (the next foreground
 * re-asks); evidence reasons return a retry delay so the caller schedules
 * exactly one trailing run.
 */
export function syncDecision(
  reason: string,
  lastSuccessfulSyncAt: number,
  now: number
): SyncDecision {
  if (!lastSuccessfulSyncAt) return { run: true };
  const elapsed = now - lastSuccessfulSyncAt;
  if (ROUTINE_REASONS.has(reason)) {
    return elapsed >= ROUTINE_SYNC_MIN_INTERVAL_MS
      ? { run: true }
      : { run: false, retryAfterMs: null };
  }
  if (EVIDENCE_REASONS.has(reason)) {
    return elapsed >= EVIDENCE_SYNC_MIN_INTERVAL_MS
      ? { run: true }
      : { run: false, retryAfterMs: EVIDENCE_SYNC_MIN_INTERVAL_MS - elapsed };
  }
  return { run: true };
}

/** Whether the rolling revalidation windows are due. */
export function revalidationDue(lastRevalidatedAt: number, now: number): boolean {
  return !lastRevalidatedAt || now - lastRevalidatedAt >= REVALIDATE_MIN_INTERVAL_MS;
}
