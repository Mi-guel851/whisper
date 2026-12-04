/**
 * The role matrix, for the Next.js side.
 *
 * There is one matrix in this repository and this is a re-export of it. The
 * Edge Functions cannot import from `lib/` (the Supabase CLI bundles a function
 * from its own directory tree) and a duplicated table is a table that will
 * drift, so the direction of the dependency is: `supabase/functions/_shared`
 * owns the definition, the app imports it, and tests/admin-console.test.mjs
 * asserts the table matches the brief's Part 5 row for row.
 *
 * The module is pure — no Deno globals, no remote imports — so it is safe in a
 * server component, in a client component and in a Node test.
 */

export * from "../../supabase/functions/_shared/adminRoles";

import {
  ADMIN_ROLES,
  PERMISSIONS,
  ROLE_MATRIX,
  permissionsFor,
  type AdminRole,
  type Permission,
} from "../../supabase/functions/_shared/adminRoles";

/** Human-readable role names, for the badge in the sidebar and the team table. */
export const ROLE_LABELS: Record<AdminRole, string> = {
  superadmin: "Superadmin",
  moderator: "Moderator",
  support: "Support",
  content: "Content",
  finance: "Finance",
  analyst: "Analyst",
};

/** One line per role, shown on the team page and in docs/ADMIN-ACCESS.md. */
export const ROLE_SUMMARIES: Record<AdminRole, string> = {
  superadmin: "Everything, including the admin team and the audit trail.",
  moderator: "Bans, content removal, the report queue and verifications.",
  support: "Reads accounts, resets passwords, reviews membership activity.",
  content: "Announcements, the keyword blocklist and media figures.",
  finance: "Coin grants and deductions, revenue, and payment reconciliation.",
  analyst: "Platform and message figures. No accounts, no revenue.",
};

/** Every role, for selects and tests. */
export const ALL_ROLES = ADMIN_ROLES;
export const ALL_PERMISSIONS = PERMISSIONS;
export const MATRIX = ROLE_MATRIX;

export function can(permissions: readonly string[] | undefined, permission: Permission): boolean {
  return Boolean(permissions?.includes(permission));
}

export { permissionsFor };
export type { AdminRole, Permission };
