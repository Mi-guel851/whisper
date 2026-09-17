import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { consume, rateLimitedResponse } from "@/lib/apiGuard";

/**
 * The expiration sweep: turns every overdue verification off, marks the
 * applications expired, and writes the expired / expiring-soon notifications.
 *
 * Same scheduler pattern as /api/calls/sweep — Vercel Cron sends
 * `Authorization: Bearer ${CRON_SECRET}`. Hobby plans allow one daily cron,
 * which is why the badge never depends on this job: every render re-checks
 * `verification_expires_at > now()`, so an overdue badge disappears from the
 * UI the moment it expires, even if the sweep runs hours later. The sweep
 * exists to flip the stored state, free the privileges at the database, and
 * notify.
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

    const guard = await consume("verification-expire", "cron", 120, 60_000);
    if (guard) return rateLimitedResponse(guard);

    const admin = getSupabaseAdmin();
    const { data, error } = await admin.rpc("expire_verifications");
    if (error) {
      console.error("[verification/expire] RPC failed:", error.message);
      return NextResponse.json({ error: "sweep failed" }, { status: 500 });
    }

    return NextResponse.json(data ?? { expired: 0 });
  } catch (err) {
    console.error("[verification/expire]", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}

/** Allow GET so a misconfigured cron probe gets a clean 405-less answer. */
export async function GET() {
  return NextResponse.json({ error: "Use POST." }, { status: 405 });
}
