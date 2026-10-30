import type { NextRequest } from "next/server";
import {
  handleAdminError,
  requireAdmin,
} from "@/lib/admin/auth";

/**
 * Approving a verification application.
 *
 * The human check happens in requireAdmin (session + allowlisted email + PIN);
 * the state change happens in `approve_verification_application`, which is
 * executable by the service role only. The RPC re-verifies the application is
 * still pending under a row lock — so two admins double-clicking, or a
 * replayed request, approve exactly once. The badge, its one-month window, the
 * notification and the audit row all commit together inside the RPC.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { db, adminId } = await requireAdmin(req);

    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) {
      return Response.json({ error: "Invalid application id." }, { status: 400 });
    }

    const { data, error } = await db.rpc("approve_verification_application", {
      application_id: id,
      admin_id: adminId,
    });

    if (error) {
      console.error("[admin/verifications/approve] RPC failed:", error.message);
      return Response.json({ error: "The approval could not be completed." }, { status: 500 });
    }

    const result = (data ?? {}) as {
      success?: boolean;
      error?: string;
      current_status?: string;
      expires_at?: string;
    };

    if (!result.success) {
      if (result.error === "not_found") {
        return Response.json({ error: "That application no longer exists." }, { status: 404 });
      }
      if (result.error === "not_pending") {
        return Response.json(
          { error: `This application has already been reviewed${result.current_status ? ` (${result.current_status})` : ""}.` },
          { status: 409 }
        );
      }
      return Response.json({ error: "The approval could not be completed." }, { status: 400 });
    }

    return Response.json({
      success: true,
      expires_at: result.expires_at,
    });
  } catch (err) {
    return handleAdminError(err, "admin/verifications/approve");
  }
}
