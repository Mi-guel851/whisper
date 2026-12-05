import type { Permission } from "@/lib/admin/roles";

/**
 * What each /admin page is for, and what a role needs to open it.
 *
 * One list, read by three things: the middleware (which redirects a role that
 * lacks the permission), the sidebar (which hides the link), and the tests
 * (which check that every page in app/admin is listed here, so a new page
 * cannot ship without deciding who may see it).
 *
 * `permissions` is a list because a page can be the union of two jobs — the
 * Moderation page is the ban queue and the keyword blocklist, and a content
 * admin who may edit keywords should be able to open it even though they may
 * not ban anyone. Any one of the listed permissions is enough.
 *
 * A page with an empty list is open to every signed-in admin. There are only
 * two: the overview and the settings page, which is where "who am I" and
 * "sign out" live.
 */

export type AdminIcon =
  | "overview"
  | "users"
  | "memberships"
  | "messages"
  | "media"
  | "moderation"
  | "content"
  | "verifications"
  | "coins"
  | "payments"
  | "announcements"
  | "reports"
  | "analytics"
  | "audit"
  | "team"
  | "system"
  | "settings";

export type AdminRoute = {
  href: string;
  label: string;
  icon: AdminIcon;
  /** Any one of these opens the page. Empty means every admin. */
  permissions: Permission[];
  /** The sidebar heading this link sits under. */
  group: "Overview" | "People" | "Content" | "Money" | "Trust" | "Team";
};

export const ADMIN_ROUTES: AdminRoute[] = [
  { href: "/admin", label: "Overview", icon: "overview", permissions: [], group: "Overview" },

  { href: "/admin/users", label: "Users", icon: "users", permissions: ["users.view"], group: "People" },
  { href: "/admin/memberships", label: "Memberships", icon: "memberships", permissions: ["memberships.view"], group: "People" },
  { href: "/admin/verifications", label: "Verifications", icon: "verifications", permissions: ["verifications.manage"], group: "People" },

  { href: "/admin/content", label: "Content", icon: "content", permissions: ["content.delete"], group: "Content" },
  { href: "/admin/reports", label: "Reports", icon: "reports", permissions: ["reports.view"], group: "Content" },
  { href: "/admin/moderation", label: "Moderation", icon: "moderation", permissions: ["users.ban", "keywords.manage"], group: "Content" },
  { href: "/admin/announcements", label: "Announcements", icon: "announcements", permissions: ["announcements.create"], group: "Content" },
  { href: "/admin/media", label: "Media", icon: "media", permissions: ["media.view"], group: "Content" },
  { href: "/admin/messages", label: "Messages", icon: "messages", permissions: ["messages.view"], group: "Content" },

  { href: "/admin/coins", label: "Coins", icon: "coins", permissions: ["coins.adjust"], group: "Money" },
  { href: "/admin/payments", label: "Payments", icon: "payments", permissions: ["payments.reconcile"], group: "Money" },
  { href: "/admin/analytics", label: "Analytics", icon: "analytics", permissions: ["analytics.view"], group: "Money" },

  { href: "/admin/audit", label: "Audit log", icon: "audit", permissions: ["audit.view"], group: "Trust" },
  { href: "/admin/system", label: "System", icon: "system", permissions: ["audit.view"], group: "Trust" },
  { href: "/admin/team", label: "Team", icon: "team", permissions: ["team.manage"], group: "Trust" },

  { href: "/admin/settings", label: "Settings", icon: "settings", permissions: [], group: "Overview" },
];

/**
 * Where the admin signs in.
 *
 * Deliberately not under `/admin`. It is the one page that cannot require a
 * session, and living outside that prefix means the gate never has to carry an
 * exception for it: there is no path under `/admin` that an unauthenticated
 * visitor can render. It is an ordinary page in every other way — the server
 * sees the request, answers `no-store` and `noindex`, and nothing about the
 * console is rendered.
 *
 * Nothing links to it, nothing redirects to it, and it is not in `robots.txt`.
 * An admin who needs it types it. That is a quieter front door, not a lock:
 * signing in still takes an admin account's password and an authenticator
 * code, and an address that is not advertised protects nothing by itself.
 */
export const ADMIN_LOGIN_PATH = "/a-d-m-i-n/login";

/**
 * Where that page used to live. Old bookmarks are not left on a dead end: a
 * signed-in admin is sent to the console, and everyone else to
 * `ADMIN_GATE_FALLBACK_PATH`.
 */
export const ADMIN_LOGIN_LEGACY_PATH = "/admin/login";

/**
 * Where the gate sends a visitor it cannot admit.
 *
 * Not the sign-in page. An `/admin` address that redirects to the sign-in page
 * publishes that page's address to everyone who types `/admin`, and the point
 * of giving sign-in an address of its own is that it is not advertised. A
 * signed-in admin whose session expired mid-task is sent here by the shell
 * instead (see `SIGNED_OUT_EVENT`), so the one case that needs the sign-in
 * page still reaches it without the server naming it.
 */
export const ADMIN_GATE_FALLBACK_PATH = "/";

/**
 * The permissions that open `pathname`, or null when the page needs none.
 *
 * Longest prefix wins, so `/admin/users/<id>` is covered by `/admin/users`
 * without being listed.
 */
export function requiredPermissions(pathname: string): Permission[] | null {
  let match: AdminRoute | null = null;
  for (const route of ADMIN_ROUTES) {
    if (pathname === route.href || pathname.startsWith(`${route.href}/`)) {
      if (!match || route.href.length > match.href.length) match = route;
    }
  }
  return match ? match.permissions : null;
}

/** True when `permissions` opens `pathname`. An unknown page needs only a session. */
export function mayOpen(pathname: string, permissions: readonly string[]): boolean {
  const required = requiredPermissions(pathname);
  if (!required || required.length === 0) return true;
  return required.some((permission) => permissions.includes(permission));
}

/** The routes a role may see in the sidebar, in the order they are listed. */
export function visibleRoutes(permissions: readonly string[]): AdminRoute[] {
  return ADMIN_ROUTES.filter((route) =>
    route.permissions.length === 0 || route.permissions.some((permission) => permissions.includes(permission))
  );
}
