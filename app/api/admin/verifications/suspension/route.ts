import type { NextRequest } from "next/server";
import { handleAdminError, requireAdmin } from "@/lib/admin/auth";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPES = new Set(["blue", "white", "legacy_blue"]);

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const { db, adminId } = await requireAdmin(req, body, "verifications.manage");
    const user = typeof body.user_id === "string" ? body.user_id : "";
    const type = typeof body.badge_type === "string" ? body.badge_type : "";
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!UUID_RE.test(user) || !TYPES.has(type) || typeof body.suspend !== "boolean" || reason.length < 3 || reason.length > 1000) {
      return Response.json({ error: "A user, badge type, suspend flag and reason are required." }, { status: 400 });
    }
    const { data, error } = await db.rpc("admin_set_badge_suspension", { p_user: user, p_type: type, p_admin: adminId, p_suspend: body.suspend, p_reason: reason });
    if (error) return Response.json({ error: "The badge state could not be changed." }, { status: 500 });
    const result = data as { success?: boolean; error?: string };
    if (!result?.success) return Response.json({ error: result?.error === "not_eligible" ? "The badge cannot be restored while eligibility or expiry rules fail." : result?.error === "not_found" ? "That badge was not found." : "The badge state could not be changed." }, { status: 400 });
    return Response.json({ success: true });
  } catch (err) {
    return handleAdminError(err, "admin/verifications/suspension");
  }
}
