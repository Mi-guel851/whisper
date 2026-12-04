import type { NextRequest } from "next/server";
import { AdminAuthError, handleAdminError, requireAdmin } from "@/lib/admin/auth";

const VIEWS = new Set(["members", "history", "transactions", "activity", "audit", "suspicious"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Audited, service-only membership operations. The browser never receives the
 * service key; requireAdmin re-validates JWT + allowlist + PIN per request. */
export async function GET(req: NextRequest) {
  try {
    const { db, adminId } = await requireAdmin(req, undefined, "memberships.view");
    const view = req.nextUrl.searchParams.get("view") ?? "members";
    if (!VIEWS.has(view)) return Response.json({ error: "Unknown membership view." }, { status: 400 });
    const user = req.nextUrl.searchParams.get("user");
    if (user && !UUID_RE.test(user)) return Response.json({ error: "Invalid user id." }, { status: 400 });
    const limit = Number(req.nextUrl.searchParams.get("limit") ?? 50);
    const offset = Number(req.nextUrl.searchParams.get("offset") ?? 0);
    const { data, error } = await db.rpc("admin_membership_overview", {
      p_admin: adminId, p_view: view, p_user: user || null,
      p_limit: Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 100) : 50,
      p_offset: Number.isFinite(offset) ? Math.max(offset, 0) : 0,
    });
    if (error) {
      const missing = error.code === "42883" || error.code === "PGRST202" || /does not exist|could not find the function/i.test(error.message ?? "");
      if (missing) return Response.json({ error: "Membership administration is not available on this server yet." }, { status: 503 });
      throw new AdminAuthError(error.message, 500);
    }
    return Response.json({ view, data: data ?? (view === "suspicious" ? {} : []) });
  } catch (err) {
    return handleAdminError(err, "admin/memberships");
  }
}
