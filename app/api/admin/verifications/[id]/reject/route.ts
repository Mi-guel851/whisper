import type { NextRequest } from "next/server";
import {
  handleAdminError,
  requireAdmin,
} from "@/lib/admin/auth";

/**
 * Rejecting a verification application, with an optional moderator reason.
 *
 * The reason is sanitized HERE and again inside the RPC (markup stripped,
 * whitespace collapsed, hard 200-character cap) — defence in depth, since the
 * text ends up in a notification the applicant reads.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_REASON = 200;

function sanitizeReason(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const stripped = raw
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!stripped) return null;
  return stripped.slice(0, MAX_REASON);
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    let body: unknown = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const { db, adminId } = await requireAdmin(req, body);

    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) {
      return Response.json({ error: "Invalid application id." }, { status: 400 });
    }

    const reason = sanitizeReason((body as { reason?: unknown })?.reason);

    const { data, error } = await db.rpc("reject_verification_application", {
      application_id: id,
      admin_id: adminId,
      reason,
    });

    if (error) {
      console.error("[admin/verifications/reject] RPC failed:", error.message);
      return Response.json({ error: "The rejection could not be completed." }, { status: 500 });
    }

    const result = (data ?? {}) as {
      success?: boolean;
      error?: string;
      current_status?: string;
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
      return Response.json({ error: "The rejection could not be completed." }, { status: 400 });
    }

    return Response.json({ success: true });
  } catch (err) {
    return handleAdminError(err, "admin/verifications/reject");
  }
}
