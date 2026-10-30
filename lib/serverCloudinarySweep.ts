import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { destroyCloudinaryUrl } from "@/lib/cloudinary.server";

/**
 * DRAINS THE CLOUDINARY DELETION QUEUE.
 *
 * `cloudinary_deletion_queue` (202608250001_feed_photo_cloudinary_sweep.sql) is
 * written by the database — when an expired feed post is swept, and when an
 * author deletes a post with photos — because Postgres cannot sign a Cloudinary
 * destroy: the API secret is a server environment variable and deliberately
 * absent from the database.
 *
 * Until this file existed, nothing drained it. The queue filled and every image
 * behind it stayed on the CDN forever: deleting a post, or letting it expire,
 * removed the row and left the picture publicly fetchable by anyone holding the
 * URL. That is the leak this closes.
 *
 * SCHEDULING: there is no cron. This deployment target is on Vercel's free tier,
 * where scheduled crons are unavailable, so the drain rides on ordinary traffic
 * the same way `lib/serverVerificationSweep.ts` does: any route that already
 * serves feed media calls `drainCloudinaryDeletionQueueSoon()`, and at most once
 * per interval per serverless instance it drains a bounded batch.
 *
 * WHY LATENCY DOES NOT MATTER HERE: a queued URL is unreferenced the moment the
 * post row is gone — the sweep queues first and deletes second — so a delayed
 * drain is a delayed cleanup, never a broken feed. Nothing reads this queue in
 * order to render anything; it is storage hygiene, so "on the next burst of
 * traffic" is a correct schedule.
 */

const SWEEP_INTERVAL_MS = 5 * 60_000;
/** Cloudinary bills per call and the drain runs inside a request; keep it small. */
const BATCH = 12;
/**
 * Where an entry stops being retried: it stays in the table with its
 * `last_error` as the audit trail, and the images stay up.
 *
 * Deliberately generous. A Cloudinary incident that outlasts a small cap would
 * abandon every entry queued during it — the exact leak this file exists to
 * close — so the number is set for hours of downtime, not minutes. Entries are
 * also drained oldest-failure-first (see the ORDER BY below), which keeps a
 * permanently broken URL from monopolising a batch while it waits out the cap.
 */
const MAX_ATTEMPTS = 50;

let lastSweepAt = 0;
let draining = false;

export type CloudinaryDrainResult = { destroyed: number; failed: number; remaining: number };

/** One batch, awaited. Used by the drain function and the explicit route. */
export async function drainCloudinaryDeletionQueue(limit = BATCH): Promise<CloudinaryDrainResult> {
  const db = getSupabaseAdmin();
  const { data, error } = await db
    .from("cloudinary_deletion_queue")
    .select("url, attempts")
    .lt("attempts", MAX_ATTEMPTS)
    /* Fresh entries before retried ones, oldest first inside each group: a URL
       that keeps failing rotates to the back of the queue instead of holding up
       the ones behind it, and nothing new is starved by a poison pill. */
    .order("attempts", { ascending: true })
    .order("queued_at", { ascending: true })
    .limit(limit);
  if (error) return { destroyed: 0, failed: 0, remaining: 0 };
  const rows = (data ?? []) as Array<{ url: string; attempts: number | null }>;
  if (rows.length === 0) return { destroyed: 0, failed: 0, remaining: 0 };

  let destroyed = 0;
  let failed = 0;
  for (const row of rows) {
    const result = await destroyCloudinaryUrl(row.url);
    if (result.ok) {
      await db.from("cloudinary_deletion_queue").delete().eq("url", row.url);
      destroyed += 1;
      continue;
    }
    failed += 1;
    await db
      .from("cloudinary_deletion_queue")
      .update({
        attempts: (row.attempts ?? 0) + 1,
        last_error: result.reason.slice(0, 500),
      })
      .eq("url", row.url);
  }

  const { count } = await db
    .from("cloudinary_deletion_queue")
    .select("url", { count: "exact", head: true })
    .lt("attempts", MAX_ATTEMPTS);

  return { destroyed, failed, remaining: count ?? 0 };
}

/**
 * Fire-and-forget, throttled per instance. Safe to call from any route that
 * already does server work; it never throws and never blocks the response.
 */
export function drainCloudinaryDeletionQueueSoon(): void {
  if (draining) return;
  const now = Date.now();
  if (now - lastSweepAt < SWEEP_INTERVAL_MS) return;
  lastSweepAt = now;
  draining = true;

  void (async () => {
    try {
      const db = getSupabaseAdmin();
      /* Cheap pre-check first: the common case (empty queue) costs one indexed
         read rather than a batch of signed destroy calls. */
      const { data, error } = await db
        .from("cloudinary_deletion_queue")
        .select("url")
        .lt("attempts", MAX_ATTEMPTS)
        .limit(1);
      if (error || !data || data.length === 0) return;
      await drainCloudinaryDeletionQueue();
    } catch {
      /* Best-effort housekeeping. A failed drain leaves an orphan, never a
         broken post: the row is already gone from the feed. */
    } finally {
      draining = false;
    }
  })();
}
