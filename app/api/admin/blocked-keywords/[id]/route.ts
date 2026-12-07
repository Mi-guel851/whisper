import type { NextRequest } from "next/server";
import {
  handleAdminError,
  logAdmin,
  requireAdmin,
} from "@/lib/admin/auth";
import { invalidateKeywordCache } from "@/lib/moderation/engine";

/**
 * PATCH — toggle active, change category/severity.
 * DELETE — remove the row (the moderation_events trail of what it blocked
 *          stays; deleting a keyword deletes the rule, not the history).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CATEGORIES = new Set(["slur", "harassment", "threat", "sexual", "spam", "abuse", "evasion"]);

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    let body: unknown = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const { db, adminId } = await requireAdmin(req, body, "keywords.manage");
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) {
      return Response.json({ error: "Invalid keyword id." }, { status: 400 });
    }

    const patch: Record<string, unknown> = {};
    const b = body as { active?: unknown; category?: unknown; severity?: unknown };
    if (typeof b.active === "boolean") patch.active = b.active;
    if (typeof b.category === "string" && CATEGORIES.has(b.category)) patch.category = b.category;
    if (b.severity === "block" || b.severity === "review") patch.severity = b.severity;

    if (Object.keys(patch).length === 0) {
      return Response.json({ error: "Nothing to update." }, { status: 400 });
    }

    const { error } = await db.from("blocked_keywords").update(patch).eq("id", id);
    if (error) {
      console.error("[admin/blocked-keywords] update failed:", error.message);
      return Response.json({ error: "Could not update the keyword." }, { status: 500 });
    }

    invalidateKeywordCache();
    await logAdmin(db, adminId, "moderation.keyword_update", null, { keyword_id: id, patch });

    return Response.json({ success: true });
  } catch (err) {
    return handleAdminError(err, "admin/blocked-keywords/[id]");
  }
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { db, adminId } = await requireAdmin(req, undefined, "keywords.manage");
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) {
      return Response.json({ error: "Invalid keyword id." }, { status: 400 });
    }

    const { error } = await db.from("blocked_keywords").delete().eq("id", id);
    if (error) {
      console.error("[admin/blocked-keywords] delete failed:", error.message);
      return Response.json({ error: "Could not remove the keyword." }, { status: 500 });
    }

    invalidateKeywordCache();
    await logAdmin(db, adminId, "moderation.keyword_delete", null, { keyword_id: id });

    return Response.json({ success: true });
  } catch (err) {
    return handleAdminError(err, "admin/blocked-keywords/[id]");
  }
}
