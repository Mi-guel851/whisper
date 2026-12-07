/**
 * The admin session cookie's name, and the one thing the browser can know
 * about it.
 *
 * This module exists so that the server half (`lib/admin/session.ts`, which
 * sets and reads the cookie) and the browser half (`lib/admin/client.ts`, which
 * only needs to know whether one is present) share the same strings. Two copies
 * of a cookie name that drift apart do not fail loudly: the panel simply stops
 * recognising its own session.
 *
 * It has no imports, so it is safe to pull into a client bundle: nothing here
 * touches `process.env`, `next/headers` or the service role key.
 */

/** The cookie the console's session token lives in. httpOnly. */
export const SESSION_COOKIE = "whisper_admin_session";

/**
 * A readable companion to the session cookie.
 *
 * `whisper_admin_session` is httpOnly, and `document.cookie` cannot see an
 * httpOnly cookie at all — not its value, not even its name. The browser still
 * has to know whether a console session is present, because that is how
 * `adminFetch` decides between sending the session cookie and sending the older
 * Supabase token and PIN. So the server sets this second cookie next to the
 * first, with the same lifetime, and removes it whenever it removes the first.
 *
 * It is not a credential. `1` is the only value it ever holds, and every
 * request is authorized by the httpOnly token or refused. What it does tell a
 * script running on this origin is that the browser is signed in to the
 * console, which is why it is not named as a credential and why it is the
 * marker, not the session, that the page may read.
 */
export const SESSION_MARKER_COOKIE = "whisper_admin_session_present";

/**
 * Whether this browser holds a console session.
 *
 * Reads the marker, never the session cookie: the session cookie is httpOnly
 * precisely so that no script can see it, and a function that looked for it
 * here would always answer "no" and send every request down the legacy path.
 *
 * This is used only to choose a transport. It is never used to decide that
 * something is allowed.
 */
export function hasConsoleSession(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie.split(";").some((part) => part.trim().startsWith(`${SESSION_MARKER_COOKIE}=`));
}
