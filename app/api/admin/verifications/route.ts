import type { NextRequest } from "next/server";
import {
  AdminAuthError,
  handleAdminError,
  requireAdmin,
} from "@/lib/admin/auth";
import { sweepExpiredVerificationsSoon } from "@/lib/serverVerificationSweep";

/**
 * The verification review queue.
 *
 * GET /api/admin/verifications?status=pending|approved|rejected|expired
 *
 * Authorization is the standard three-part admin gate (validated session +
 * allowlisted email + PIN) via requireAdmin — hiding this route in the UI
 * would protect nothing, and this is the proof: the data only exists behind
 * a service-role-only RPC.
 */

const STATUSES = new Set(["pending", "approved", "rejected", "expired"]);

export async function GET(req: NextRequest) {
  try {
    const { db } = await requireAdmin(req);

    /* No cron on this deployment: admin traffic keeps the expiry sweep alive,
       so the queue never shows badges the predicate already considers dead. */
    sweepExpiredVerificationsSoon();

    const status = req.nextUrl.searchParams.get("status");
    const limit = Number(req.nextUrl.searchParams.get("limit") ?? 50);
    const offset = Number(req.nextUrl.searchParams.get("offset") ?? 0);

    const pStatus = status && STATUSES.has(status) ? status : null;

    const { data, error } = await db.rpc("admin_verification_queue", {
      p_status: pStatus,
      p_limit: Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 100) : 50,
      p_offset: Number.isFinite(offset) ? Math.max(offset, 0) : 0,
    });

    if (error) {
      const missing =
        error.code === "42883" ||
        error.code === "PGRST202" ||
        /does not exist|could not find the function/i.test(error.message ?? "");
      if (missing) {
        return Response.json(
          { error: "The verification queue is not available on this server yet." },
          { status: 503 }
        );
      }
      throw new AdminAuthError(error.message, 500);
    }

    return Response.json({ applications: data ?? [] });
  } catch (err) {
    return handleAdminError(err, "admin/verifications");
  }
}
