import type { NextRequest } from "next/server";
import { handleAdminError, requireAdmin } from "@/lib/admin/auth";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CATEGORIES = new Set(["community", "hate_speech", "integrity", "other"]);

/** Records a moderator-confirmed violation. Raw reports are never passed here as
 * confirmed; the admin must explicitly choose confirmed and give a reason. */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const { db, adminId } = await requireAdmin(req, body, "verifications.manage");
    const user = typeof body.user_id === "string" ? body.user_id : "";
    const category = typeof body.category === "string" ? body.category : "";
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    const source = typeof body.source_id === "string" && UUID_RE.test(body.source_id) ? body.source_id : null;
    if (!UUID_RE.test(user) || !CATEGORIES.has(category) || reason.length < 3 || reason.length > 1000 || typeof body.confirmed !== "boolean") {
      return Response.json({ error: "A user, category, confirmed flag and reason are required." }, { status: 400 });
    }
    const { data, error } = await db.rpc("admin_record_verification_violation", { p_user: user, p_admin: adminId, p_category: category, p_reason: reason, p_source: source, p_confirmed: body.confirmed });
    if (error) return Response.json({ error: "The violation could not be recorded." }, { status: 500 });
    const result = data as { success?: boolean; id?: string };
    if (!result?.success) return Response.json({ error: "The violation could not be recorded." }, { status: 400 });
    return Response.json({ success: true, id: result.id });
  } catch (err) {
    return handleAdminError(err, "admin/verifications/violations");
  }
}
