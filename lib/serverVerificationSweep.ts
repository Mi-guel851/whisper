import { getSupabaseAdmin } from "@/lib/supabase/admin";

/** Opportunistic expiry housekeeping. Correctness never depends on this sweep:
 * every membership/verification predicate re-checks timestamps server-side. The
 * sweep normalizes stored rows and emits events; it never deducts coins. */
const SWEEP_INTERVAL_MS = 5 * 60_000;
let lastSweepAt = 0;

export function sweepExpiredVerificationsSoon(): void {
  const now = Date.now();
  if (now - lastSweepAt < SWEEP_INTERVAL_MS) return;
  lastSweepAt = now;
  void (async () => {
    try {
      const db = getSupabaseAdmin();
      await db.rpc("expire_memberships");
    } catch {
      /* Best-effort; live predicates remain authoritative. */
    }
  })();
}
