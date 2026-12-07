import type { NextRequest } from "next/server";
import { handleAdminError, requireAdmin, requirePermission } from "@/lib/admin/auth";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    let body: Record<string, unknown> = {};
    try { body = (await req.json()) as Record<string, unknown>; } catch { /* empty */ }
    /* The gate first, then the role: `requirePermission` is what makes this a
       console action rather than "any admin". */
    const admin = await requireAdmin(req, body);
    requirePermission(admin, "verifications.manage");
    const { db, adminId } = admin;
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) return Response.json({ error: "Invalid application id." }, { status: 400 });
    const reason = typeof body.reason === "string" ? body.reason.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, 1000) : null;
    const { data, error } = await db.rpc("admin_review_verification", {
      p_application: id, p_admin: adminId, p_approve: false, p_reason: reason || null,
      p_integrity: false, p_enhanced: false, p_legacy_ack: false,
    });
    if (error) {
      if (error.code === "42501" && /cannot review their own application/i.test(error.message)) {
        return Response.json({ error: "Only a superadmin can review their own application." }, { status: 403 });
      }
      console.error("[admin/verifications/reject] RPC failed:", error.message);
      return Response.json({ error: "The rejection could not be completed." }, { status: 500 });
    }
    const result = (data ?? {}) as { success?: boolean; error?: string; current_status?: string };
    if (!result.success) {
      if (result.error === "not_found") return Response.json({ error: "That application no longer exists." }, { status: 404 });
      if (result.error === "not_pending") return Response.json({ error: `This application has already been reviewed${result.current_status ? ` (${result.current_status})` : ""}.` }, { status: 409 });
      return Response.json({ error: "The rejection could not be completed." }, { status: 400 });
    }
    return Response.json({ success: true });
  } catch (err) {
    return handleAdminError(err, "admin/verifications/reject");
  }
}
