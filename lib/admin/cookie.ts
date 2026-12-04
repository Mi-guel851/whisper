/**
 * The console session cookie's name, and the one thing the browser can know
 * about it.
 *
 * This module exists so that the server half (`lib/admin/session.ts`, which
 * sets and reads the cookie) and the browser half (`lib/admin/client.ts`, which
 * only needs to know whether one is present) share a single string. Two copies
 * of a cookie name that drift apart do not fail loudly: the panel simply stops
 * recognising its own session.
 *
 * It has no imports, so it is safe to pull into a client bundle: nothing here
 * touches `process.env`, `next/headers` or the service role key.
 */

/** The cookie the console's session token lives in. */
export const SESSION_COOKIE = "whisper_admin_session";

/**
 * Whether this browser holds a console session.
 *
 * The cookie is httpOnly, so its *value* is invisible to JavaScript — which is
 * the point. Its presence is not a secret: the server decides what the holder
 * may do, and a script that can see "there is a cookie" cannot forge one.
 *
 * This is used only to choose a transport. It is never used to decide that
 * something is allowed.
 */
export function hasConsoleSession(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie.split(";").some((part) => part.trim().startsWith(`${SESSION_COOKIE}=`));
}
