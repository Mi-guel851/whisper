/**
 * admin-get-audit-log — the console's audit trail.
 *
 * `admin_actions`, read with the service role. Superadmin only (`audit.view`),
 * because the trail names every admin, every IP they signed in from, and every
 * account they opened.
 *
 * THE CLIENT CANNOT READ THIS TABLE
 *
 * 202612030003 adds a restrictive policy that hides every row written by the
 * console from every client role, whatever any other policy says. So this
 * function is the only reader, and it is the only reader that can be audited
 * for reading.
 *
 * Keyset-paged on `created_at desc` with an id tiebreak, because two actions in
 * the same millisecond are common (a ban writes two rows) and OFFSET would
 * either skip or repeat one of them.
 */

import { jsonResponse, methodNotAllowed, requireRole, serveAdmin } from "../_shared/adminAuth.ts";
import { clampInt, isUuid } from "../_shared/adminCore.ts";

const STATUSES = new Set(["all", "success", "failed", "blocked"]);

serveAdmin("admin-get-audit-log", async (req) => {
  if (req.method !== "GET") return methodNotAllowed(["GET"]);

  const auth = await requireRole(req, "audit.view");
  if (!auth.ok) return auth.response;
  const { supabase } = auth.ctx;

  const params = new URL(req.url).searchParams;
  const limit = clampInt(params.get("limit"), 50, 1, 200);
  const before = params.get("before");
  const beforeId = params.get("beforeId");
  const actionPrefix = (params.get("action") ?? "").trim().slice(0, 60);
  const statusParam = params.get("status") ?? "all";
  const status = STATUSES.has(statusParam) ? statusParam : "all";
  const adminId = params.get("admin");

  let query = supabase
    .from("admin_actions")
    .select(
      "id, action_type, status, created_at, admin_id, admin_user_id, role, ip_address, user_agent, target_user_id, target_table, target_id, old_value, new_value, metadata, admin_users:admin_user_id(email)"
    )
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);

  if (before && beforeId && !Number.isNaN(new Date(before).getTime()) && isUuid(beforeId)) {
    /* (created_at, id) < (before, beforeId), expressed the way PostgREST can
       evaluate it: older than `before`, or the same instant with a smaller id. */
    query = query.or(`created_at.lt.${before},and(created_at.eq.${before},id.lt.${beforeId})`);
  } else if (before && !Number.isNaN(new Date(before).getTime())) {
    query = query.lt("created_at", before);
  }

  if (actionPrefix) query = query.like("action_type", `${actionPrefix}%`);
  if (status !== "all") query = query.eq("status", status);
  if (adminId && isUuid(adminId)) query = query.eq("admin_user_id", adminId);

  const { data, error } = await query;
  if (error) {
    console.error("[admin-get-audit-log] query failed:", error.code, error.message);
    return jsonResponse({ error: "Could not load the audit trail.", code: "query_failed" }, 500);
  }

  const rows = (data ?? []) as Array<{
    id: string;
    created_at: string;
    admin_users?: { email?: string | null } | { email?: string | null }[] | null;
  }>;

  const entries = rows.map((row) => {
    const joined = Array.isArray(row.admin_users) ? row.admin_users[0] : row.admin_users;
    return { ...row, admin_email: joined?.email ?? null, admin_users: undefined };
  });

  const last = entries[entries.length - 1];
  return jsonResponse({
    entries,
    nextCursor: entries.length === limit && last ? { before: last.created_at, beforeId: last.id } : null,
  });
});
