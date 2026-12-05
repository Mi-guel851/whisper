/**
 * admin-manage-admins — the team.
 *
 * Superadmin only (`team.manage`, which only superadmin holds).
 *
 *   GET                                  → every admin, without secrets
 *   POST { email, role, notes }          → add an admin
 *   PATCH { id, role?, is_active?, notes?, unlock?, reset_totp? }
 *
 * WHO IS THE FIRST SUPERADMIN
 *
 * Nobody, from here. The first row is inserted by hand in the SQL editor
 * (docs/ADMIN-ACCESS.md) because somebody has to be first and the person who
 * can run SQL already holds the highest privilege there is. Every admin after
 * that comes through this function.
 *
 * WHAT AN INVITATION IS, AND IS NOT
 *
 * No email is sent and no account is created. `email` must already belong to a
 * Whisper account; the row binds that account to a role. The person then signs
 * in at /a-d-m-i-n/login with their own password and enrols an authenticator on
 * their first visit — which is why a new admin is created with `totp_enabled`
 * false and can do nothing until they have.
 *
 * THE GUARD RAILS
 *
 *   • You cannot change your own role or deactivate yourself. The console has
 *     no path to lock its last operator out.
 *   • The last active superadmin cannot be demoted or deactivated, whoever asks.
 *   • Deactivating an admin, or resetting their authenticator, revokes every
 *     session they hold. A role change that left a live session behind would
 *     take effect on the next login, which is not what "demoted" means.
 */

import {
  jsonResponse,
  methodNotAllowed,
  readJsonBody,
  requireSuperadmin,
  revokeAllSessions,
  serveAdmin,
} from "../_shared/adminAuth.ts";
import { isAdminRole, type AdminRole } from "../_shared/adminRoles.ts";
import { isUuid } from "../_shared/adminCore.ts";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The columns the team table shows. `totp_secret` is never selected. */
const TEAM_COLUMNS =
  "id, user_id, email, role, is_active, totp_enabled, failed_login_attempts, locked_until, last_login_at, last_login_ip, last_login_country, notes, created_at, updated_at";

type TeamRow = {
  id: string;
  user_id: string;
  email: string | null;
  role: AdminRole;
  is_active: boolean;
  totp_enabled: boolean;
  failed_login_attempts: number;
  locked_until: string | null;
  last_login_at: string | null;
  last_login_ip: string | null;
  last_login_country: string | null;
  notes: string | null;
  created_at: string;
};

serveAdmin("admin-manage-admins", async (req) => {
  if (!["GET", "POST", "PATCH"].includes(req.method)) return methodNotAllowed(["GET", "POST", "PATCH"]);

  const auth = await requireSuperadmin(req);
  if (!auth.ok) return auth.response;
  const { supabase, admin, audit } = auth.ctx;

  if (req.method === "GET") {
    const { data, error } = await supabase
      .from("admin_users")
      .select(TEAM_COLUMNS)
      .order("created_at", { ascending: true });

    if (error) {
      console.error("[admin-manage-admins] list failed:", error.message);
      return jsonResponse({ error: "Could not load the team.", code: "query_failed" }, 500);
    }

    const rows = (data ?? []) as TeamRow[];
    return jsonResponse({
      admins: rows.map((row) => ({
        ...row,
        locked: Boolean(row.locked_until && new Date(row.locked_until).getTime() > Date.now()),
      })),
    });
  }

  if (req.method === "POST") {
    const body = await readJsonBody(req);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const role = body.role;
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : null;

    if (!EMAIL_PATTERN.test(email) || email.length > 254) {
      return jsonResponse({ error: "Enter a valid email address.", code: "bad_request" }, 400);
    }
    if (!isAdminRole(role)) {
      return jsonResponse({ error: "Choose a valid role.", code: "bad_request" }, 400);
    }

    const { data: userId, error: lookupError } = await supabase.rpc("admin_find_user_by_email", { p_email: email });
    if (lookupError) {
      console.error("[admin-manage-admins] account lookup failed:", lookupError.message);
      return jsonResponse({ error: "Could not look that account up.", code: "lookup_failed" }, 500);
    }
    if (!userId) {
      return jsonResponse(
        { error: "No Whisper account has that email. They need an account before they can be an admin.", code: "no_such_account" },
        404
      );
    }

    const { data: existing } = await supabase.from("admin_users").select("id").eq("user_id", userId).maybeSingle();
    if (existing) {
      return jsonResponse({ error: "That account is already an admin.", code: "already_admin" }, 409);
    }

    const { data: created, error } = await supabase
      .from("admin_users")
      .insert({ user_id: userId, email, role, notes, created_by: admin.id })
      .select(TEAM_COLUMNS)
      .single();

    if (error || !created) {
      console.error("[admin-manage-admins] create failed:", error?.message);
      return jsonResponse({ error: "Could not add that admin.", code: "create_failed" }, 500);
    }

    await audit({
      action: "team.admin_created",
      targetTable: "admin_users",
      targetId: (created as TeamRow).id,
      newValue: { email, role, is_active: true },
    });

    return jsonResponse({ admin: created }, 201);
  }

  /* ---- PATCH ---- */
  const body = await readJsonBody(req);
  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!isUuid(id)) {
    return jsonResponse({ error: "That is not a valid admin id.", code: "bad_request" }, 400);
  }

  const { data: target, error: targetError } = await supabase
    .from("admin_users")
    .select(TEAM_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  if (targetError) {
    console.error("[admin-manage-admins] lookup failed:", targetError.message);
    return jsonResponse({ error: "Could not load that admin.", code: "query_failed" }, 500);
  }
  if (!target) {
    return jsonResponse({ error: "No such admin.", code: "not_found" }, 404);
  }

  const row = target as TeamRow;
  const isSelf = row.id === admin.id;

  const nextRole = body.role === undefined ? row.role : body.role;
  if (!isAdminRole(nextRole)) {
    return jsonResponse({ error: "Choose a valid role.", code: "bad_request" }, 400);
  }
  const nextActive = body.is_active === undefined ? row.is_active : body.is_active === true;
  const nextNotes =
    body.notes === undefined ? row.notes : typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : null;
  const unlock = body.unlock === true;
  const resetTotp = body.reset_totp === true;

  if (isSelf && (nextRole !== row.role || !nextActive || resetTotp)) {
    return jsonResponse(
      { error: "You cannot change your own role, deactivate yourself, or reset your own authenticator.", code: "self_change" },
      409
    );
  }

  /* The last active superadmin. Counted after the proposed change, so the
     check is "would any be left", not "is there one now". */
  const losingSuperadmin = row.role === "superadmin" && row.is_active && (nextRole !== "superadmin" || !nextActive);
  if (losingSuperadmin) {
    const { count, error: countError } = await supabase
      .from("admin_users")
      .select("id", { count: "exact", head: true })
      .eq("role", "superadmin")
      .eq("is_active", true)
      .neq("id", row.id);

    if (countError) {
      console.error("[admin-manage-admins] superadmin count failed:", countError.message);
      return jsonResponse({ error: "Could not verify the team. Try again.", code: "query_failed" }, 500);
    }
    if ((count ?? 0) === 0) {
      return jsonResponse(
        { error: "This is the last active superadmin. Promote someone else first.", code: "last_superadmin" },
        409
      );
    }
  }

  const update: Record<string, unknown> = { role: nextRole, is_active: nextActive, notes: nextNotes };
  if (unlock) {
    update.failed_login_attempts = 0;
    update.locked_until = null;
  }
  if (resetTotp) {
    update.totp_enabled = false;
    update.totp_secret = null;
    update.last_totp_step = null;
    update.failed_login_attempts = 0;
    update.locked_until = null;
  }

  const { data: updated, error } = await supabase
    .from("admin_users")
    .update(update)
    .eq("id", row.id)
    .select(TEAM_COLUMNS)
    .single();

  if (error || !updated) {
    console.error("[admin-manage-admins] update failed:", error?.message);
    return jsonResponse({ error: "Could not update that admin.", code: "update_failed" }, 500);
  }

  /* A session that survives a demotion, a deactivation or an authenticator
     reset is a session with the old authority. */
  let revoked = 0;
  if (nextRole !== row.role || !nextActive || resetTotp) {
    revoked = await revokeAllSessions(row.id, null, resetTotp ? "authenticator_reset" : "role_or_status_changed");
  }

  await audit({
    action: resetTotp
      ? "team.totp_reset"
      : nextRole !== row.role
        ? "team.role_changed"
        : !nextActive && row.is_active
          ? "team.admin_deactivated"
          : nextActive && !row.is_active
            ? "team.admin_reactivated"
            : unlock
              ? "team.admin_unlocked"
              : "team.admin_updated",
    targetTable: "admin_users",
    targetId: row.id,
    oldValue: { role: row.role, is_active: row.is_active, totp_enabled: row.totp_enabled, locked_until: row.locked_until },
    newValue: { role: nextRole, is_active: nextActive, totp_enabled: resetTotp ? false : row.totp_enabled, locked_until: unlock ? null : row.locked_until },
    metadata: { sessions_revoked: revoked },
  });

  return jsonResponse({ admin: updated, sessions_revoked: revoked });
});
