/**
 * admin-verify-session — "is this cookie still good, and who is it?"
 *
 * Called by the Next.js middleware on every /admin request, and by
 * `requireAdmin` for the legacy routes. It is the most-called function in the
 * console, so it does the least: verify the token, refresh the idle window if
 * it is stale, and answer with the admin and the permissions the UI needs.
 *
 * IT DOES NOT REQUIRE A PERMISSION
 *
 * Every admin has a session, whatever their role, and every admin must be able
 * to see who they are and to sign out. `requireSession` is the gate; the
 * permissions come back in the response for the caller to act on.
 *
 * THE RATE LIMIT IS HIGH ON PURPOSE
 *
 * Next.js prefetches links, so a person clicking through the console produces a
 * dozen calls a minute. `verify` allows 300 a minute per session — enough that
 * nobody is ever locked out by it, low enough that a stolen cookie cannot be
 * used to enumerate anything at scale.
 */

import {
  errorResponse,
  getSupabase,
  jsonResponse,
  methodNotAllowed,
  publicAdmin,
  readRequestMeta,
  readSessionToken,
  requireProxy,
  serveAdmin,
  verifySession,
  writeAudit,
} from "../_shared/adminAuth.ts";

/** Best-effort housekeeping: one call in fifty prunes long-dead sessions. */
async function maybePurge(): Promise<void> {
  const draw = new Uint32Array(1);
  crypto.getRandomValues(draw);
  if (draw[0] % 50 !== 0) return;
  const { error } = await getSupabase().rpc("admin_purge_expired_sessions");
  if (error) console.warn("[admin-verify-session] session purge unavailable:", error.message);
}

serveAdmin("admin-verify-session", async (req) => {
  if (req.method !== "GET" && req.method !== "POST") return methodNotAllowed(["GET", "POST"]);
  await requireProxy(req);

  const meta = readRequestMeta(req.headers);
  const token = readSessionToken(req);
  if (!token) return errorResponse(401, "no_session", "Sign in to the admin console.");

  const verified = await verifySession(token, meta, "verify");
  const { admin, session } = verified;

  /* A country change is recorded once, not once per request: the session's own
     country is moved forward, so the next request from the same place is not a
     change. The audit row keeps both sides. */
  if (verified.countryChanged) {
    await getSupabase().from("admin_sessions").update({ country: meta.country }).eq("id", session.id);
    await writeAudit(admin, meta, {
      action: "session.country_changed",
      status: "success",
      metadata: { from: session.country, to: meta.country, session_id: session.id },
    });
  }

  await maybePurge();

  return jsonResponse({
    admin: publicAdmin(admin, verified.permissions),
    session: {
      id: session.id,
      expires_at: verified.expiresAt,
      ip_changed: verified.ipChanged,
      country_changed: verified.countryChanged,
    },
  });
});
