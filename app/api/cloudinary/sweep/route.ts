import { NextRequest, NextResponse } from "next/server";
import { consume, rateLimitedResponse } from "@/lib/apiGuard";
import { drainCloudinaryDeletionQueue } from "@/lib/serverCloudinarySweep";

/**
 * Drains `cloudinary_deletion_queue`: destroys the images behind feed posts that
 * expired or were deleted.
 *
 * The queue is written by the database (see
 * 202608250001_feed_photo_cloudinary_sweep.sql and
 * 202610300003_feed_delete_queues_cloudinary.sql) because Postgres cannot sign a
 * Cloudinary destroy call — the API secret lives only in this process. This
 * route is the half that holds the secret.
 *
 * Normally nobody calls this: `drainCloudinaryDeletionQueueSoon()` rides on feed
 * media traffic (this deployment target has no cron). The route exists so the
 * queue can be cleared deliberately — from an operator, or from a scheduler if
 * the project ever moves to a plan with crons.
 *
 * Authorization: the same `Authorization: Bearer ${CRON_SECRET}` contract as
 * /api/calls/sweep and /api/verification/expire. No client may trigger it: the
 * queue is deliberately unreadable to anon and authenticated roles, and a
 * public drain endpoint would be a CDN-deletion primitive.
 */
export async function POST(req: NextRequest) {
  try {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) {
      return NextResponse.json({ error: "Sweeping is not configured on this server." }, { status: 501 });
    }
    const header = req.headers.get("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token || token !== cronSecret) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }

    const guard = await consume("cloudinary-sweep", "cron", 60, 60_000);
    if (guard) return rateLimitedResponse(guard);

    const result = await drainCloudinaryDeletionQueue(50);
    return NextResponse.json(result);
  } catch (err) {
    console.error("[cloudinary/sweep]", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}

/** Allow GET so a misconfigured probe gets a clean 405-less answer. */
export async function GET() {
  return NextResponse.json({ error: "Use POST." }, { status: 405 });
}
