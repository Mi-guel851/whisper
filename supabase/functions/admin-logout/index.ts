/**
 * admin-logout — ending sessions, one or all of them.
 *
 *   GET   → the admin's own sessions, for /admin/settings
 *   POST  { session_id }   revoke one
 *   POST  { all: true }    revoke every session except this one
 *   POST  {}               revoke this one (what the Sign out button sends)
 *
 * Sign-out has to do something on the server. Clearing a cookie only forgets
 * the token; the row would stay usable for the rest of its eight hours to
 * anyone who copied it. Revoking is what makes "sign out" mean "this token is
 * dead".
 *
 * Revoking another admin's session is not possible from here: the update is
 * scoped to `admin_user_id = caller`. A superadmin who needs to cut someone
 * else's access deactivates the account (admin-manage-admins), which revokes
 * every session that admin holds.
 */

import {
  jsonResponse,
  methodNotAllowed,
  publicSession,
  readJsonBody,
  requireSession,
  revokeAllSessions,
  revokeSession,
  serveAdmin,
  type SessionRow,
} from "../_shared/adminAuth.ts";

serveAdmin("admin-logout", async (req) => {
  if (req.method !== "GET" && req.method !== "POST") return methodNotAllowed(["GET", "POST"]);

  const auth = await requireSession(req);
  if (!auth.ok) return auth.response;
  const { ctx } = auth;

  if (req.method === "GET") {
    const { data, error } = await ctx.supabase
      .from("admin_sessions")
      .select(
        "id, admin_user_id, session_token_hash, token_lookup, ip_address, user_agent, country, created_at, last_active_at, expires_at, revoked"
      )
      .eq("admin_user_id", ctx.admin.id)
      .order("last_active_at", { ascending: false })
      .limit(20);

    if (error) {
      console.error("[admin-logout] session list failed:", error.message);
      return jsonResponse({ error: "Could not list sessions.", code: "list_failed" }, 500);
    }

    const rows = (data ?? []) as SessionRow[];
    return jsonResponse({
      sessions: rows.map((row) => publicSession(row, row.id === ctx.session.id)),
    });
  }

  const body = await readJsonBody(req);

  if (body.all === true) {
    const revoked = await revokeAllSessions(ctx.admin.id, ctx.session.id, "signed_out_everywhere_else");
    await ctx.audit({ action: "auth.sessions_revoked", status: "success", metadata: { count: revoked } });
    return jsonResponse({ ok: true, revoked });
  }

  const target = typeof body.session_id === "string" ? body.session_id : ctx.session.id;

  /* Scoped to the caller's own sessions: a session id belonging to somebody
     else matches no row and revokes nothing. */
  const { data: owned, error: lookupError } = await ctx.supabase
    .from("admin_sessions")
    .select("id")
    .eq("id", target)
    .eq("admin_user_id", ctx.admin.id)
    .maybeSingle();

  if (lookupError || !owned) {
    return jsonResponse({ error: "No such session.", code: "not_found" }, 404);
  }

  await revokeSession(target, target === ctx.session.id ? "signed_out" : "revoked_by_admin");
  await ctx.audit({
    action: target === ctx.session.id ? "auth.logout" : "auth.session_revoked",
    status: "success",
    targetTable: "admin_sessions",
    targetId: target,
  });

  return jsonResponse({ ok: true, signed_out: target === ctx.session.id });
});
