import type { Session } from "@supabase/supabase-js";

/**
 * READING THE SESSION THE PHONE ALREADY HAS.
 *
 * THE BUG THIS CLOSES
 *
 * Cold start, no network (a plane, a tunnel, a dead spot). The app asked
 * `supabase.auth.getSession()` for the session — which, when the stored access
 * token has expired, is not a local read at all: supabase-js first awaits a
 * **token refresh over the network**. Offline that request cannot succeed, so
 * the answer came back empty, and the app opened on the signed-out surface — a
 * signed-in user, with a perfectly good session sitting on disk, staring at a
 * login screen. Doing it again after the token age crossed an hour was reliably
 * reproducible.
 *
 * The session is *already on the device*. `persistSession: true` stores it under
 * `sb-<project-ref>-auth-token` in the same AsyncStorage the app reads for
 * everything else. Reading that entry is a local operation with no network in
 * it, so it is the honest answer to "who is signed in?" on a cold start, and it
 * is available in milliseconds.
 *
 * WHAT IS RESTORED
 *
 * A stored session carries the refresh token, which is the part that matters:
 * the moment there is a network, supabase-js refreshes from it and the app is
 * fully live again. The access token in the entry may be expired — this module
 * says so plainly (`isSessionExpired`) rather than pretending otherwise, so a
 * caller can avoid firing requests it knows will 401.
 *
 * THIS IS NOT AN AUTH BYPASS
 *
 * Nothing here grants access to anything. It reads back a token the device was
 * already given, and the server still verifies every request with it. A device
 * with no stored session is signed out, which is why `readStoredSession()`
 * returning null is the only path to the login screen.
 *
 * Pure: no storage, no React, no I/O. `lib/sessionRestore.ts` does the reading.
 */

/**
 * The storage key supabase-js derives for this project.
 *
 * Verified against the installed client (`@supabase/supabase-js` 2.116.0):
 * `sb-${new URL(url).hostname.split(".")[0]}-auth-token`. A build pointed at
 * `https://abcdefgh.supabase.co` therefore stores `sb-abcdefgh-auth-token`, and
 * one pointed at the local stack uses `sb-localhost-auth-token`. Matching this
 * exactly is the whole job of the function — a wrong key reads as "signed out".
 */
export function authStorageKey(supabaseUrl: string | null | undefined): string | null {
  const url = typeof supabaseUrl === "string" ? supabaseUrl.trim() : "";
  if (!url) return null;
  try {
    const host = new URL(url).hostname;
    const projectRef = host.split(".")[0];
    if (!projectRef) return null;
    return `sb-${projectRef}-auth-token`;
  } catch {
    return null;
  }
}

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/**
 * The `exp` claim of a JWT, in epoch milliseconds, or null when it cannot be
 * read. Never throws: a token is opaque data from storage, and a malformed one
 * must not take the launch down with it.
 */
export function jwtExpiryMs(token: string | null | undefined): number | null {
  const value = nonEmptyString(token);
  if (!value) return null;
  const segment = value.split(".")[1];
  if (!segment) return null;
  try {
    /* base64url → base64, then pad, because `atob` accepts neither the URL-safe
       alphabet nor an unpadded length. */
    const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as unknown;
    const exp = asRecord(payload)?.exp;
    return typeof exp === "number" && Number.isFinite(exp) ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * A stored session, normalized into the shape the app consumes.
 *
 * `access_token`, `refresh_token` and `user.id` are required — a session missing
 * any of them cannot do anything, and treating it as a session would show the
 * app's signed-in surface to nobody. Everything else is repaired rather than
 * demanded, because supabase-js versions have added and dropped bookkeeping
 * fields and an app that refuses to start over `token_type` is worse than one
 * that assumes `bearer`.
 */
export function normalizeStoredSession(value: unknown): Session | null {
  const record = asRecord(value);
  if (!record) return null;

  const accessToken = nonEmptyString(record.access_token);
  const refreshToken = nonEmptyString(record.refresh_token);
  const user = asRecord(record.user);
  const userId = nonEmptyString(user?.id);
  if (!accessToken || !refreshToken || !userId) return null;

  const expiresIn = typeof record.expires_in === "number" && Number.isFinite(record.expires_in) ? record.expires_in : 3600;
  const fromToken = jwtExpiryMs(accessToken);
  const expiresAt =
    typeof record.expires_at === "number" && Number.isFinite(record.expires_at)
      ? record.expires_at
      : fromToken !== null
        ? Math.floor(fromToken / 1000)
        : Math.floor(Date.now() / 1000) + expiresIn;

  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    /* Typed as the literal "bearer" by the SDK: the stored value is not worth
       negotiating over, and every token Supabase issues is a bearer. */
    token_type: "bearer",
    expires_in: expiresIn,
    expires_at: expiresAt,
    user: user as unknown as Session["user"],
  };
}

/** The JSON string supabase-js holds, or a session object, both accepted. */
export function parseStoredSession(raw: string | null | undefined): Session | null {
  const value = nonEmptyString(raw);
  if (!value) return null;
  try {
    return normalizeStoredSession(JSON.parse(value));
  } catch {
    /* A half-written entry (the process died mid-save) is not a session. */
    return null;
  }
}

/** True when the access token is past its expiry. `skewMs` guards the boundary. */
export function isSessionExpired(session: Session | null | undefined, nowMs = Date.now(), skewMs = 30_000): boolean {
  const expiresAt = session?.expires_at;
  if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return false;
  return expiresAt * 1000 - skewMs <= nowMs;
}
