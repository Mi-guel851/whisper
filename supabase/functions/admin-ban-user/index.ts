/**
 * admin-ban-user — banning and unbanning an account.
 *
 *   POST { user_id, action: "ban", reason, duration }   duration ∈ permanent | 1h | 24h | 7d | 30d | 90d
 *   POST { user_id, action: "unban" }
 *
 * Ban and unban are one function and one permission (`users.ban`) because they
 * are one decision: a role that may impose a ban may lift one, and splitting
 * them would let the two drift apart.
 *
 * WHAT ACTUALLY STOPS A BANNED USER
 *
 *   1. THE DATABASE (load-bearing). `admin_ban_user` writes `user_bans`, and
 *      the before-insert triggers on messages, posts, likes, reactions and coin
 *      transactions refuse everything the account does. Most of Whisper's
 *      writes go straight from the browser to PostgREST under the visitor's own
 *      JWT, so this is the only layer a hand-written request cannot route
 *      around.
 *   2. GOTRUE. `ban_duration` sets `auth.users.banned_until`, which ends an
 *      existing session at its next refresh. Best effort, and reported honestly
 *      in the response: if GoTrue refuses the call, the database ban still
 *      enforces everything.
 *   3. THE CLIENT (UX only). The app shows a banned account why it cannot post.
 *
 * Nothing is deleted. A ban flips rows; every whisper, message and post the
 * account made stays where it is, and an unban restores full access.
 */

import { jsonResponse, methodNotAllowed, readJsonBody, requireRole, serveAdmin } from "../_shared/adminAuth.ts";
import { isUuid } from "../_shared/adminCore.ts";
import { isProtectedAdminEmail } from "../_shared/adminEmails.ts";

/** The console's duration keys, and the Go duration GoTrue wants for each. */
const DURATIONS: Record<string, { go: string; ms: number }> = {
  permanent: { go: "none", ms: 0 },
  "1h": { go: "1h", ms: 60 * 60 * 1000 },
  "24h": { go: "24h", ms: 24 * 60 * 60 * 1000 },
  "7d": { go: "168h", ms: 7 * 24 * 60 * 60 * 1000 },
  "30d": { go: "720h", ms: 30 * 24 * 60 * 60 * 1000 },
  "90d": { go: "2160h", ms: 90 * 24 * 60 * 60 * 1000 },
};

/*
 * Accounts that cannot be banned from the console: the two operator identities
 * (`isProtectedAdminEmail`, shared with the Next.js side) and every account in
 * `admin_users`.
 *
 * Neither check is authorization — `users.ban` already decided that. They are
 * guard rails against locking the operator out of their own product, and they
 * keep a moderation action separate from a team action: deactivating an admin
 * is done in Team, with its own permission and its own audit row, and it does
 * not touch the person's ability to use Whisper.
 */

serveAdmin("admin-ban-user", async (req) => {
  if (req.method !== "POST") return methodNotAllowed(["POST"]);

  const auth = await requireRole(req, "users.ban", { action: "ban" });
  if (!auth.ok) return auth.response;
  const { supabase, admin, audit } = auth.ctx;

  const body = await readJsonBody(req);
  const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";
  const action = body.action === "unban" ? "unban" : body.action === "ban" ? "ban" : null;

  if (!isUuid(userId) || !action) {
    return jsonResponse({ error: "Send a user_id and an action of ban or unban.", code: "bad_request" }, 400);
  }

  const { data: target, error: targetError } = await supabase.auth.admin.getUserById(userId);
  if (targetError || !target?.user) {
    return jsonResponse({ error: "Could not verify the target account.", code: "target_unavailable" }, 503);
  }

  /* An admin's product account is not bannable from the console. Deactivating
     an admin is a team action, with its own permission and its own audit row,
     and it does not touch the person's ability to use Whisper. */
  const { data: targetAdmin } = await supabase
    .from("admin_users")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
  if (targetAdmin) {
    await audit({ action: `denied.user.${action}`, status: "blocked", targetUserId: userId, metadata: { reason: "target_is_admin" } });
    return jsonResponse({ error: "Admin accounts cannot be banned. Deactivate them in Team instead.", code: "target_is_admin" }, 403);
  }
  if (isProtectedAdminEmail(target.user.email)) {
    return jsonResponse({ error: "Operator accounts cannot be banned.", code: "protected_account" }, 403);
  }

  if (action === "unban") {
    /* GoTrue first: it clears `banned_until`, so an account whose database rows
       were already inactive (an expired temporary ban) still gets its session
       unblocked. The other order leaves a window where the row says unbanned
       and GoTrue still refuses the token. */
    let sessionsRestored = false;
    let restoreError: string | null = null;
    try {
      const { error } = await supabase.auth.admin.updateUserById(userId, { ban_duration: "0s" });
      if (error) restoreError = error.message;
      else sessionsRestored = true;
    } catch (err) {
      restoreError = err instanceof Error ? err.message : String(err);
    }
    if (restoreError) console.error("[admin-ban-user] session restore failed:", restoreError);

    const { data: cleared, error } = await supabase.rpc("admin_unban_user", {
      p_user_id: userId,
      p_by: admin.userId,
    });
    if (error) {
      console.error("[admin-ban-user] unban failed:", error.code, error.message);
      return jsonResponse({ error: "Could not lift the ban.", code: "unban_failed" }, 500);
    }

    await audit({
      action: "user.unbanned",
      targetUserId: userId,
      targetTable: "user_bans",
      targetId: userId,
      metadata: { sessions_restored: sessionsRestored },
    });

    return jsonResponse({ cleared: Boolean(cleared), sessionsRestored, restoreError });
  }

  /* A reason is required and capped. Required because a ban with no reason is
     unappealable and unauditable; capped because it is shown verbatim on the
     banned user's screen. */
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
  if (reason.length < 3) {
    return jsonResponse({ error: "A reason is required.", code: "bad_request" }, 400);
  }

  const durationKey = typeof body.duration === "string" ? body.duration : "permanent";
  const duration = DURATIONS[durationKey];
  if (!duration) {
    return jsonResponse({ error: "Unknown ban duration.", code: "bad_request" }, 400);
  }

  const isPermanent = durationKey === "permanent";
  const expiresAt = isPermanent ? null : new Date(Date.now() + duration.ms).toISOString();

  const { data: ban, error } = await supabase.rpc("admin_ban_user", {
    p_user_id: userId,
    p_reason: reason,
    p_duration: isPermanent ? "permanent" : "temporary",
    p_expires_at: expiresAt,
    p_banned_by: admin.userId,
  });
  if (error) {
    console.error("[admin-ban-user] ban failed:", error.code, error.message);
    return jsonResponse({ error: "Could not ban that account.", code: "ban_failed" }, 500);
  }

  let sessionsRevoked = false;
  let revokeError: string | null = null;
  try {
    const { error: authError } = await supabase.auth.admin.updateUserById(userId, {
      ban_duration: duration.go,
    });
    if (authError) {
      revokeError = authError.message;
    } else {
      sessionsRevoked = true;
      await supabase.rpc("admin_mark_sessions_revoked", {
        p_ban_id: (ban as { id?: string })?.id ?? null,
      });
    }
  } catch (err) {
    revokeError = err instanceof Error ? err.message : String(err);
  }
  if (revokeError) console.error("[admin-ban-user] session revoke failed:", revokeError);

  await audit({
    action: "user.banned",
    targetUserId: userId,
    targetTable: "user_bans",
    targetId: (ban as { id?: string })?.id ?? userId,
    metadata: { reason: reason.slice(0, 200), duration: durationKey, expires_at: expiresAt, sessions_revoked: sessionsRevoked },
  });

  return jsonResponse({
    ban,
    sessionsRevoked,
    revokeError,
    /* Echoed so the console can say "session revoked" or "database ban only"
       without guessing which of the two happened. */
    enforcement: sessionsRevoked ? "database + session revoked" : "database",
  });
});
