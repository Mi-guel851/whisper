import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { drainCloudinaryDeletionQueue } from "@/lib/serverCloudinarySweep";

/**
 * RETIRES EXPIRED FEED POSTS ON TRAFFIC.
 *
 * `cleanup_expired_public_feed_posts()` is the only thing that actually deletes
 * an expired post — every read filters on `expires_at > now()`, so a post past
 * its deadline is already invisible, but its row (and its photos) stay until
 * something sweeps them.
 *
 * Historically the sweep was a `pg_cron` job (`202607310001`, rescheduled by
 * `202608080001`). That job only exists when pg_cron is installed — the same
 * migration says so out loud and leaves a NOTICE when it is not — and this
 * deployment cannot assume it. Without the job, expired posts are hidden but
 * never deleted, which means their pictures never reach
 * `cloudinary_deletion_queue` and never get destroyed: the leak the purge work
 * exists to close would come back the moment the extension is missing.
 *
 * So the sweep also rides on traffic, exactly like `serverVerificationSweep`:
 * any request that already serves feed media calls this, and at most once per
 * interval per instance it checks whether anything is past its deadline and, if
 * so, runs the RPC and immediately drains the queue that RPC just filled. The
 * cron job, where it exists, simply makes the same sweep happen sooner.
 *
 * Nothing user-visible depends on this running: a lapsed post is already
 * unreadable. This is deletion, and deletion arriving a few minutes late is
 * still deletion.
 */

const SWEEP_INTERVAL_MS = 5 * 60_000;
let lastSweepAt = 0;
let busy = false;

export function sweepExpiredFeedPostsSoon(): void {
  if (busy) return;
  const now = Date.now();
  if (now - lastSweepAt < SWEEP_INTERVAL_MS) return;
  lastSweepAt = now;
  busy = true;

  void (async () => {
    try {
      const db = getSupabaseAdmin();

      /* Cheap pre-check: the common case (nothing expired) costs one indexed
         read instead of the delete transaction. */
      const { data, error } = await db
        .from("public_feed_posts")
        .select("id")
        .lte("expires_at", new Date().toISOString())
        .limit(1);
      if (error || !data || data.length === 0) return;

      const { data: deleted, error: sweepError } = await db.rpc("cleanup_expired_public_feed_posts");
      if (sweepError) {
        console.error("[feed-expiry] cleanup failed:", sweepError.message);
        return;
      }

      /* The RPC queued every picture those posts carried. Drain now rather than
         waiting for the next trigger, so deletion and destruction land together
         and the queue cannot quietly grow behind a throttled cron. */
      if (Number(deleted ?? 0) > 0) await drainCloudinaryDeletionQueue();
    } catch {
      /* Best-effort housekeeping. The post is already hidden by the read
         filters; a missed sweep only delays the row's deletion. */
    } finally {
      busy = false;
    }
  })();
}
