import type { NextRequest } from "next/server";
import { AdminAuthError, handleAdminError, requireAdmin } from "@/lib/admin/auth";
import { sweepExpiredVerificationsSoon } from "@/lib/serverVerificationSweep";

/** Membership-backed verification queue. Service-only RPC; requireAdmin is the
 * JWT + allowlist + PIN boundary. Legacy paid applications remain reviewable. */
const STATUSES = new Set(["pending", "approved", "rejected", "expired"]);

export async function GET(req: NextRequest) {
  try {
    const { db, adminId } = await requireAdmin(req, undefined, "verifications.manage");
    sweepExpiredVerificationsSoon();
    const status = req.nextUrl.searchParams.get("status");
    const limit = Number(req.nextUrl.searchParams.get("limit") ?? 50);
    const offset = Number(req.nextUrl.searchParams.get("offset") ?? 0);
    const { data, error } = await db.rpc("admin_member_verification_queue", {
      p_admin: adminId,
      p_status: status && STATUSES.has(status) ? status : null,
      p_limit: Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 100) : 50,
      p_offset: Number.isFinite(offset) ? Math.max(offset, 0) : 0,
    });
    if (error) {
      const missing = error.code === "42883" || error.code === "PGRST202" || /does not exist|could not find the function/i.test(error.message ?? "");
      if (missing) return Response.json({ error: "The membership verification queue is not available on this server yet." }, { status: 503 });
      throw new AdminAuthError(error.message, 500);
    }
    return Response.json({ applications: data ?? [] });
  } catch (err) {
    return handleAdminError(err, "admin/verifications");
  }
}
