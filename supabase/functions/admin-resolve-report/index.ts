/**
 * admin-resolve-report — moving a report through the queue.
 *
 * Four states, the ones the schema allows: pending, reviewing, resolved,
 * dismissed. `resolved` and `dismissed` stamp `reviewed_at` in
 * `admin_set_report_status`, because the difference between "reviewed and
 * dismissed" and "never looked at" is the whole value of a moderation queue
 * six months later.
 *
 * The note is optional and capped at 500 characters. It is stored on the report
 * rather than in the audit metadata, so a moderator's reasoning lives next to
 * the thing it is about.
 */

import { jsonResponse, methodNotAllowed, readJsonBody, requireRole, serveAdmin } from "../_shared/adminAuth.ts";
import { isUuid } from "../_shared/adminCore.ts";

const STATUSES = new Set(["pending", "reviewing", "resolved", "dismissed"]);

serveAdmin("admin-resolve-report", async (req) => {
  if (req.method !== "POST") return methodNotAllowed(["POST"]);

  const auth = await requireRole(req, "reports.resolve");
  if (!auth.ok) return auth.response;
  const { supabase, admin, audit } = auth.ctx;

  const body = await readJsonBody(req);
  const reportId = typeof body.report_id === "string" ? body.report_id.trim() : "";
  const status = typeof body.status === "string" ? body.status : "";

  if (!isUuid(reportId) || !STATUSES.has(status)) {
    return jsonResponse({ error: "Send a report_id and a valid status.", code: "bad_request" }, 400);
  }

  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : null;

  const { error } = await supabase.rpc("admin_set_report_status", {
    p_report_id: reportId,
    p_status: status,
    p_note: note,
    p_by: admin.userId,
  });

  if (error) {
    console.error("[admin-resolve-report] update failed:", error.code, error.message);
    return jsonResponse({ error: "Could not update that report.", code: "update_failed" }, 500);
  }

  await audit({
    action: `report.${status}`,
    targetTable: "public_feed_reports",
    targetId: reportId,
    metadata: { note: note?.slice(0, 200) ?? null },
  });

  return jsonResponse({ ok: true, report_id: reportId, status });
});
