import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { TEMP_PASSWORD_MAX_AGE_MS } from "@/lib/admin/tempPassword";

/**
 * Opportunistic sweep for temporary passwords that have gone stale.
 *
 * Deliberately the same shape as `lib/serverVerificationSweep.ts`, for the same
 * reason: the deployment runs on Vercel's free tier where scheduled crons are
 * not available (vercel.json is cron-free, and tests/security-hardening.test.mjs
 * fails if that changes), so a job that needs to run "every so often" rides on
 * ordinary server traffic instead.
 *
 * WHAT IT DOES
 *
 * At most once per interval per serverless instance, it calls
 * `public.flag_stale_temp_passwords()` (202610060002 §D4), which writes one
 * `admin_actions` row per temporary password that has been in force for more
 * than 24 hours and has not already been warned about.
 *
 * WHERE IT IS CALLED FROM
 *
 * app/api/admin/users — every page of the Users table. That is the only screen
 * where the result of the sweep is visible (a red badge on the row), so it is
 * also the only place where running it changes anything an operator would
 * notice. The Edge Function calls the same RPC on every reset, which covers the
 * case of an admin who resets and never opens the panel again.
 *
 * WHAT IT IS NOT
 *
 * It is not enforcement. Nothing is signed out, no password is invalidated —
 * this code cannot invalidate one, because the value was never stored. The
 * `temp_password_expired` badge on a Users row is computed in the route from
 * the timestamp, so it is correct the instant the account goes stale whether or
 * not this has run. The sweep only writes the audit row that says somebody
 * should follow up.
 */

const SWEEP_INTERVAL_MS = 5 * 60_000;
let lastSweepAt = 0;

export function sweepStaleTempPasswordsSoon(): void {
  const now = Date.now();
  if (now - lastSweepAt < SWEEP_INTERVAL_MS) return;
  lastSweepAt = now;

  void (async () => {
    try {
      const db = getSupabaseAdmin();

      /* Cheap pre-check so the overwhelmingly common case — nobody is holding a
         stale temporary password — costs one indexed read on the partial index
         from 202610060001 §C1 rather than an RPC round trip. */
      const { data, error } = await db
        .from("profiles")
        .select("id")
        .eq("must_change_password", true)
        .not("temp_password_set_at", "is", null)
        .lt("temp_password_set_at", new Date(now - TEMP_PASSWORD_MAX_AGE_MS).toISOString())
        .limit(1);

      if (error || !data || data.length === 0) return;

      const { data: logged, error: rpcError } = await db.rpc("flag_stale_temp_passwords");
      if (rpcError) {
        /* A missing 202610060002 is the only realistic cause, and the panel
           works fine without it. */
        console.warn(
          "[temp-password-sweep] flag_stale_temp_passwords unavailable — apply " +
            "supabase/migrations/202610060002_admin_actions.sql:",
          rpcError.message
        );
        return;
      }
      if (typeof logged === "number" && logged > 0) {
        console.warn(`[temp-password-sweep] logged ${logged} expired temporary password(s).`);
      }
    } catch {
      /* Best-effort housekeeping; the badge in the route stays correct anyway. */
    }
  })();
}
