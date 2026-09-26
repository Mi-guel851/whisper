/**
 * Stand-in for lib/admin/auth, which the feed routes import for one constant.
 *
 * The real module cannot be loaded by Node's strip-only TypeScript mode: its
 * `AdminError` class uses a constructor parameter property
 * (`readonly status: number`), which is a type-level transform and not a type
 * annotation. Stubbing it keeps the route handlers themselves — the thing this
 * suite actually exercises — running unmodified.
 */
export const BANNED_MESSAGE =
  "This account has been suspended and cannot post. Contact support if you think this is a mistake.";

export async function requireAdmin() {
  throw new Error("requireAdmin is not available in the feed-moderation test");
}

export function handleAdminError() {
  throw new Error("handleAdminError is not available in the feed-moderation test");
}

export async function logAdmin() {
  /* no-op */
}
