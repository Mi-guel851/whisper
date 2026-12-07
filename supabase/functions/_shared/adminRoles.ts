/**
 * THE ROLE MATRIX.
 *
 * One table, read by every admin Edge Function through `requireRole`, and by
 * the console UI through lib/admin/roles.ts (which tests/admin-console.test.mjs
 * keeps byte-for-byte in step with this file — the two run in different
 * runtimes and cannot import each other).
 *
 * A role is a job, not a rank. A moderator can do things a finance admin
 * cannot and the other way round; `superadmin` is the only role that holds
 * every key. Adding a permission means adding it here and in the UI — there is
 * no second place where a role is decided.
 *
 * The keys are permissions, not functions, so that "ban a user" and "lift a
 * ban" are the same decision and cannot drift apart.
 */

export const ADMIN_ROLES = [
  "superadmin",
  "moderator",
  "support",
  "content",
  "finance",
  "analyst",
] as const;

export type AdminRole = (typeof ADMIN_ROLES)[number];

export const PERMISSIONS = [
  /* Look at the user list and open one account. */
  "users.view",
  /* Ban and unban. */
  "users.ban",
  /* Issue a temporary password. */
  "users.reset_password",
  /* Remove a public post or reply. */
  "content.delete",
  /* Read the report queue. */
  "reports.view",
  /* Move a report to reviewing / resolved / dismissed. */
  "reports.resolve",
  /* Publish an announcement. */
  "announcements.create",
  /* Credit or deduct coins. */
  "coins.adjust",
  /* Read platform aggregates. */
  "analytics.view",
  /* Read the revenue figures inside those aggregates. */
  "revenue.view",
  /* Read the audit trail. */
  "audit.view",
  /* Create, deactivate, re-role and unlock admins. */
  "team.manage",
  /* Enrol a TOTP authenticator. Superadmin-only, and the one permission a
     superadmin holds before their authenticator is enrolled. */
  "totp.setup",

  /* ----------------------------------------------------------------------
   * The console pages that predate the role matrix.
   *
   * The brief's table does not cover them, but the console has them and a page
   * with no permission is a page anyone can open. These are the roles that fit
   * each job. They are listed after the brief's own permissions so the two
   * groups are never confused: everything above this line is Part 5 verbatim,
   * everything below is this project's extension for features that already
   * existed.
   * ---------------------------------------------------------------------- */

  /* Membership overview and activity review. */
  "memberships.view",
  /* Approve, reject, suspend and record a violation on a verification. */
  "verifications.manage",
  /* Read the payment reconciliation report and recover a named reference. */
  "payments.reconcile",
  /* Add, edit and remove blocked keywords. */
  "keywords.manage",
  /* Message volume figures. Counts only — no message content is readable by
     anyone, at any role. */
  "messages.view",
  /* Media counts. */
  "media.view",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/**
 * Who holds each permission. This is Part 5 of the brief, verbatim:
 *
 *   view user list/detail   superadmin, moderator, support
 *   ban / unban             superadmin, moderator
 *   reset password          superadmin, support
 *   delete content          superadmin, moderator
 *   view / resolve reports  superadmin, moderator
 *   create announcements    superadmin, content
 *   grant / deduct coins    superadmin, finance
 *   view analytics          superadmin, finance, analyst
 *   view revenue            superadmin, finance
 *   view audit log          superadmin
 *   manage admin team       superadmin
 */
export const ROLE_MATRIX: Readonly<Record<Permission, readonly AdminRole[]>> = {
  "users.view": ["superadmin", "moderator", "support"],
  "users.ban": ["superadmin", "moderator"],
  "users.reset_password": ["superadmin", "support"],
  "content.delete": ["superadmin", "moderator"],
  "reports.view": ["superadmin", "moderator"],
  "reports.resolve": ["superadmin", "moderator"],
  "announcements.create": ["superadmin", "content"],
  "coins.adjust": ["superadmin", "finance"],
  "analytics.view": ["superadmin", "finance", "analyst"],
  "revenue.view": ["superadmin", "finance"],
  "audit.view": ["superadmin"],
  "team.manage": ["superadmin"],
  "totp.setup": ["superadmin"],

  /* Legacy console pages — see the note above the permission list. */
  "memberships.view": ["superadmin", "support", "finance"],
  "verifications.manage": ["superadmin", "moderator"],
  "payments.reconcile": ["superadmin", "finance"],
  "keywords.manage": ["superadmin", "moderator", "content"],
  "messages.view": ["superadmin", "moderator", "analyst"],
  "media.view": ["superadmin", "moderator", "content"],
};

export function isAdminRole(value: unknown): value is AdminRole {
  return typeof value === "string" && (ADMIN_ROLES as readonly string[]).includes(value);
}

export function isPermission(value: unknown): value is Permission {
  return typeof value === "string" && (PERMISSIONS as readonly string[]).includes(value);
}

/**
 * What a role may do.
 *
 * A superadmin whose authenticator is not enrolled yet gets `totp.setup` and
 * nothing else: Part 2 requires TOTP for superadmins, and the only way to
 * enrol one is to log in first. Every other path through the console stays
 * shut until they do.
 */
export function permissionsFor(role: AdminRole, totpEnabled: boolean): Permission[] {
  if (role === "superadmin" && !totpEnabled) return ["totp.setup"];
  return PERMISSIONS.filter((permission) => ROLE_MATRIX[permission].includes(role));
}
