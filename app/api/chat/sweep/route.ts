import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Physical deletion backstop for the 24-hour chat expiry (202612240001).
 *
 * `sweep_expired_direct_messages()` hard-deletes messages older than 24 hours
 * from conversations where BOTH participants still have the default ON, reaps
 * their Cloudinary/storage assets, cascades reactions and pins, and fires the
 * existing DELETE broadcast so open web/native threads drop them immediately.
 *
 * This route is an *optional backstop*, not the scheduler: vercel.json stays
 * cron-free (free-tier Vercel has no scheduled crons), both clients call the
 * user-scoped `sweep_my_expired_direct_messages()` lazily when opening chats
 * or the inbox, and pg_cron runs the same function when installed. The lazy
 * sweep is what guarantees close-to-24-hour deletion regardless of cadence;
 * this endpoint lets an operator trigger a full drain with a cron secret.
 *
 * Authorization: `Authorization: Bearer ${CRON_SECRET}` (Vercel Cron style).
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

    const admin = getSupabaseAdmin();
    let deleted = 0;
    // Drain until the batch is exhausted (bounded to protect a cron invocation).
    for (let pass = 0; pass < 20; pass++) {
      const { data, error } = await admin.rpc("sweep_expired_direct_messages", { p_limit: 500 });
      if (error) {
        console.error("[chat/sweep] sweep_expired_direct_messages failed:", error.message);
        return NextResponse.json({ error: "sweep failed" }, { status: 500 });
      }
      const count = Number(data ?? 0);
      deleted += count;
      if (count < 500) break;
    }

    return NextResponse.json({ deleted });
  } catch (err) {
    console.error("[chat/sweep]", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
