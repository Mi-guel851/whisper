import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Opportunistic replacement for the Vercel cron that used to schedule
 * `expire_verifications()`.
 *
 * The deployment target runs on Vercel's free tier, where scheduled crons are
 * not available, so the sweep now rides on ordinary traffic instead: any
 * server route that already touches verification state calls this, and at
 * most once per interval per serverless instance it checks whether anything
 * is past expiry and runs the sweep RPC.
 *
 * Correctness never depended on the cron: every badge render and every
 * verification predicate re-checks `verification_expires_at > now()`, so the
 * badge disappears the instant it expires even if no sweep has run yet. The
 * sweep only normalises the stored rows (is_verified flag, application
 * status) and emits the expired/expiring-soon notifications.
 */

const SWEEP_INTERVAL_MS = 5 * 60_000;
let lastSweepAt = 0;

export function sweepExpiredVerificationsSoon(): void {
  const now = Date.now();
  if (now - lastSweepAt < SWEEP_INTERVAL_MS) return;
  lastSweepAt = now;

  void (async () => {
    try {
      const db = getSupabaseAdmin();
      /* Cheap pre-check so the common case (nothing expired) costs one
         indexed read instead of an RPC round trip. */
      const { data, error } = await db
        .from("profiles")
        .select("id")
        .eq("is_verified", true)
        .not("verification_expires_at", "is", null)
        .lt("verification_expires_at", new Date().toISOString())
        .limit(1);
      if (error || !data || data.length === 0) return;
      await db.rpc("expire_verifications");
    } catch {
      /* Best-effort housekeeping; the live predicates keep the product correct. */
    }
  })();
}
