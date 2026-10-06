/**
 * How long a temporary password stays fresh, and what "not fresh" means here.
 *
 * ONE NUMBER, THREE READERS. The Edge Function's sweep calls
 * `public.flag_stale_temp_passwords()`, whose default is `interval '24 hours'`;
 * this constant is the same 24 hours on the side that renders it, so the badge
 * on a Users row and the `temp_password_expired` row in `admin_actions` appear
 * at the same moment rather than a page load apart.
 *
 * It is a plain module and not part of `lib/admin/client.ts` because both halves
 * of the panel need it: the API routes compute `temp_password_expired`
 * server-side, and a client that wanted to show a live "issued 26h ago" would
 * import the same number rather than inventing a second one.
 *
 * WHY THE FLAG EXPIRES AT ALL
 *
 * A temporary password is a secret that has already been through a chat thread.
 * The longer it is in force, the more places it has been copy-pasted and the
 * less likely the person it was issued to is ever going to replace it. After a
 * day it has stopped being a handover and started being a permanent shared
 * password, which is exactly what an admin reset was supposed to end — so it is
 * worth a row in the audit trail and a red badge on the row.
 *
 * Expiring the flag does NOT sign the account out or invalidate the password.
 * Nothing here can: the value is in GoTrue and is not recoverable by anyone,
 * least of all this code. What expires is the patience — the panel starts
 * telling the admin the handover did not complete.
 */

/** Matches `public.flag_stale_temp_passwords`'s default interval. */
export const TEMP_PASSWORD_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * True when a temporary password issued at `issuedAt` is past its useful life.
 *
 * A null or unparseable timestamp reads as "not expired" rather than as
 * "expired forever": `must_change_password` set without a
 * `temp_password_set_at` is a row this migration did not write, and shouting
 * about it on every load is worse than saying nothing.
 */
export function isTempPasswordExpired(issuedAt: string | null | undefined): boolean {
  if (!issuedAt) return false;
  const then = new Date(issuedAt).getTime();
  if (Number.isNaN(then)) return false;
  return Date.now() - then > TEMP_PASSWORD_MAX_AGE_MS;
}
