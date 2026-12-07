import type { NextRequest } from "next/server";
import { handleAdminError, requireAdmin } from "@/lib/admin/auth";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const { db, adminId } = await requireAdmin(req, body, "memberships.view");
    const user = typeof body.user_id === "string" ? body.user_id : "";
    const day = typeof body.day === "string" ? body.day : "";
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!UUID_RE.test(user) || !/^\d{4}-\d{2}-\d{2}$/.test(day) || reason.length < 3 || reason.length > 1000 || typeof body.qualified !== "boolean") {
      return Response.json({ error: "A user, UTC day, qualified flag and review reason are required." }, { status: 400 });
    }
    const { data, error } = await db.rpc("admin_review_activity_day", { p_user: user, p_day: day, p_admin: adminId, p_qualified: body.qualified, p_reason: reason });
    if (error) return Response.json({ error: "The activity day could not be reviewed." }, { status: 500 });
    const result = data as { success?: boolean; error?: string };
    if (!result?.success) return Response.json({ error: result?.error === "not_found" ? "That activity day was not found." : "The activity day could not be reviewed." }, { status: 400 });
    return Response.json({ success: true });
  } catch (err) {
    return handleAdminError(err, "admin/memberships/activity");
  }
}
