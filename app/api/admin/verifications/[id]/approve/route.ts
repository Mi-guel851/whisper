import type { NextRequest } from "next/server";
import { handleAdminError, requireAdmin, requirePermission } from "@/lib/admin/auth";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Human approval only. The RPC re-checks Blue membership/conduct (or White activity/integrity) under a
 * row lock; legacy paid applications need an explicit legacy acknowledgement. */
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
    const { data, error } = await db.rpc("admin_review_verification", {
      p_application: id,
      p_admin: adminId,
      p_approve: true,
      p_reason: typeof body.reason === "string" ? body.reason.slice(0, 1000) : null,
      p_integrity: body.integrity === true,
      p_enhanced: body.enhanced === true,
      p_legacy_ack: body.legacy_ack === true,
    });
    if (error) {
      /* 42501 is raised by the self-review rule and by the admin guard; the
         message is what tells them apart. */
      if (error.code === "42501" && /cannot review their own application/i.test(error.message)) {
        return Response.json({ error: "Only a superadmin can review their own application." }, { status: 403 });
      }
      console.error("[admin/verifications/approve] RPC failed:", error.message);
      return Response.json({ error: "The approval could not be completed." }, { status: 500 });
    }
    const result = (data ?? {}) as { success?: boolean; error?: string; current_status?: string; expires_at?: string; badge_type?: string; eligibility?: unknown };
    if (!result.success) {
      if (result.error === "not_found") return Response.json({ error: "That application no longer exists." }, { status: 404 });
      if (result.error === "not_pending") return Response.json({ error: `This application has already been reviewed${result.current_status ? ` (${result.current_status})` : ""}.` }, { status: 409 });
      if (result.error === "integrity_review_required") return Response.json({ error: "Record the required integrity review before approving." }, { status: 400 });
      if (result.error === "legacy_acknowledgement_required") return Response.json({ error: "Confirm the legacy paid-badge acknowledgement before approving." }, { status: 400 });
      if (result.error === "not_eligible") return Response.json({ error: "The applicant no longer meets the requirements for this badge. Refresh the queue to see the current server checks.", eligibility: result.eligibility }, { status: 409 });
      return Response.json({ error: "The approval could not be completed." }, { status: 400 });
    }
    return Response.json({ success: true, expires_at: result.expires_at, badge_type: result.badge_type });
  } catch (err) {
    return handleAdminError(err, "admin/verifications/approve");
  }
}
