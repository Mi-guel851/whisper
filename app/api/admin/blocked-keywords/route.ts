import type { NextRequest } from "next/server";
import {
  handleAdminError,
  logAdmin,
  requireAdmin,
} from "@/lib/admin/auth";
import { invalidateKeywordCache } from "@/lib/moderation/engine";

/**
 * Moderator management of the feed blocklist.
 *
 * GET  — list (newest first). Admin eyes only; the table has zero client
 *        policies, so this route (behind requireAdmin + service role) is the
 *        only way a browser ever sees these rows.
 * POST — add a term. { keyword, category?, severity? }
 */

const CATEGORIES = new Set(["slur", "harassment", "threat", "sexual", "spam", "abuse", "evasion"]);

export async function GET(req: NextRequest) {
  try {
    const { db } = await requireAdmin(req, undefined, "keywords.manage");

    const { data, error } = await db
      .from("blocked_keywords")
      .select("id, keyword, category, severity, active, created_at, updated_at")
      .order("created_at", { ascending: false })
      .limit(500);

    if (error) {
      console.error("[admin/blocked-keywords] list failed:", error.message);
      return Response.json({ error: "Could not load the blocklist." }, { status: 500 });
    }

    return Response.json({ keywords: data ?? [] });
  } catch (err) {
    return handleAdminError(err, "admin/blocked-keywords");
  }
}

export async function POST(req: NextRequest) {
  try {
    let body: unknown = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const { db, adminId } = await requireAdmin(req, body, "keywords.manage");

    const keyword = String((body as { keyword?: unknown })?.keyword ?? "")
      .replace(/<[^>]*>/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase()
      .slice(0, 100);

    if (keyword.length < 1) {
      return Response.json({ error: "Enter a keyword to block." }, { status: 400 });
    }

    const categoryRaw = String((body as { category?: unknown })?.category ?? "abuse");
    const category = CATEGORIES.has(categoryRaw) ? categoryRaw : "abuse";
    const severity = (body as { severity?: unknown })?.severity === "review" ? "review" : "block";

    const { data, error } = await db
      .from("blocked_keywords")
      .insert({ keyword, category, severity, active: true })
      .select("id, keyword, category, severity, active, created_at")
      .single();

    if (error) {
      if (error.code === "23505") {
        return Response.json({ error: "That keyword is already on the list." }, { status: 409 });
      }
      console.error("[admin/blocked-keywords] insert failed:", error.message);
      return Response.json({ error: "Could not add the keyword." }, { status: 500 });
    }

    invalidateKeywordCache();
    await logAdmin(db, adminId, "moderation.keyword_add", null, {
      keyword_id: data.id,
      category,
      severity,
    });

    return Response.json({ success: true, keyword: data });
  } catch (err) {
    return handleAdminError(err, "admin/blocked-keywords");
  }
}
