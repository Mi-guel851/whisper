/**
 * The server side of the admin session: the cookie, and the call to the Edge
 * Functions that verify it.
 *
 * WHY THE CONSOLE TALKS TO SUPABASE FUNCTIONS AT ALL
 *
 * Authorization for the console lives in `supabase/functions/_shared/adminAuth.ts`
 * — one role matrix, one session table, one audit trail — and it has to stay
 * there. A second implementation in Next.js would be a second thing to get
 * wrong, and the two would drift. So the Next.js layer does not decide anything
 * about who an admin is: it carries the token, forwards the request, and
 * renders the answer.
 *
 * WHY THE PROXY EXISTS
 *
 * The session token is in an httpOnly cookie, which is what stops a cross-site
 * script from reading it and a cross-site request from riding it. JavaScript
 * therefore cannot put it in a header, and a cookie set by an Edge Function on
 * `*.supabase.co` would not be sent to the app's own origin. The proxy
 * (`app/api/admin/console/[fn]/route.ts`) is the piece that reads the cookie
 * and calls the function. It authenticates itself with the service role key,
 * which is why the functions can trust the client address it forwards.
 */

import { SESSION_COOKIE, SESSION_MARKER_COOKIE } from "@/lib/admin/cookie";
import type { AdminRole, Permission } from "@/lib/admin/roles";

/* Re-exported so existing importers keep working; the values live in
   lib/admin/cookie.ts because the browser half needs them too. */
export { SESSION_COOKIE, SESSION_MARKER_COOKIE };
/** Idle lifetime, in seconds. Matches `admin_touch_session`'s window. */
export const SESSION_IDLE_SECONDS = 8 * 60 * 60;
/** The shortest Max-Age worth setting, so a stale cookie is dropped, not kept. */
const MIN_COOKIE_SECONDS = 60;

export type AdminIdentity = {
  /** admin_users.id */
  id: string;
  /** auth.users.id — the same person as the product knows them. */
  user_id: string;
  email: string | null;
  role: AdminRole;
  totp_enabled: boolean;
  permissions: Permission[];
};

export type SessionInfo = {
  id: string;
  expires_at: string;
  ip_changed: boolean;
  country_changed: boolean;
};

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const IPV6 = /^[0-9a-f:]{2,45}$/i;

function plausibleIp(value: string | null): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed || trimmed.length > 45) return null;
  if (IPV4.test(trimmed)) return trimmed.split(".").every((part) => Number(part) <= 255) ? trimmed : null;
  return IPV6.test(trimmed) && trimmed.includes(":") ? trimmed : null;
}

/**
 * The browser's address, as the platform reports it.
 *
 * `x-vercel-forwarded-for` is the one header a client cannot set on Vercel;
 * `x-real-ip` is the equivalent elsewhere. `x-forwarded-for` is the fallback
 * and its first entry is the original client in the standard proxy chain.
 *
 * This is what the audit trail records and what the rate limiter buckets by.
 * It is deliberately not a security boundary on its own: an address can be
 * shared (an office, a carrier NAT) or change mid-session.
 */
export function clientAddress(headers: Headers): string {
  return (
    plausibleIp(headers.get("x-vercel-forwarded-for")) ??
    plausibleIp(headers.get("x-real-ip")) ??
    plausibleIp((headers.get("x-forwarded-for") ?? "").split(",")[0] ?? null) ??
    "0.0.0.0"
  );
}

export function clientCountry(headers: Headers): string | null {
  const value = (headers.get("x-vercel-ip-country") ?? headers.get("cf-ipcountry") ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(value) ? value : null;
}

/** The session token from a Cookie header, or null. */
export function readSessionCookie(headers: Headers): string | null {
  const cookie = headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== SESSION_COOKIE) continue;
    const value = decodeURIComponent(part.slice(separator + 1).trim());
    return /^[0-9a-f]{128}$/.test(value) ? value : null;
  }
  return null;
}

function cookieAttributes(maxAgeSeconds: number, httpOnly: boolean): string {
  return [
    "Path=/",
    httpOnly ? "HttpOnly" : "",
    /* Secure is dropped only for a plain-http localhost request, where the
       browser would otherwise silently refuse to store the cookie at all and
       the console would be unusable in local development. */
    process.env.NODE_ENV === "production" ? "Secure" : "",
    "SameSite=Lax",
    `Max-Age=${Math.max(MIN_COOKIE_SECONDS, Math.floor(maxAgeSeconds))}`,
  ]
    .filter(Boolean)
    .join("; ");
}

function secondsUntil(expiresAt: string | Date): number {
  const expires = typeof expiresAt === "string" ? new Date(expiresAt).getTime() : expiresAt.getTime();
  return Number.isFinite(expires) ? (expires - Date.now()) / 1000 : SESSION_IDLE_SECONDS;
}

/** A `Set-Cookie` value for a live session. httpOnly: no script can read it. */
export function sessionCookieHeader(token: string, expiresAt: string | Date): string {
  return `${SESSION_COOKIE}=${token}; ${cookieAttributes(secondsUntil(expiresAt), true)}`;
}

/**
 * The readable companion, set and removed with the session cookie.
 *
 * `hasConsoleSession()` in lib/admin/cookie.ts looks for this one. It carries
 * no credential — see the note there — and exists only so the page knows which
 * credential to send.
 */
export function sessionMarkerCookieHeader(expiresAt: string | Date): string {
  return `${SESSION_MARKER_COOKIE}=1; ${cookieAttributes(secondsUntil(expiresAt), false)}`;
}

/** A `Set-Cookie` value that removes the cookie. */
export function clearSessionCookieHeader(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${
    process.env.NODE_ENV === "production" ? "; Secure" : ""
  }`;
}

/** A `Set-Cookie` value that removes the marker. */
export function clearSessionMarkerCookieHeader(): string {
  return `${SESSION_MARKER_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0${
    process.env.NODE_ENV === "production" ? "; Secure" : ""
  }`;
}

/** Whether the request already carries the marker cookie. */
export function hasSessionMarker(headers: Headers): boolean {
  const cookie = headers.get("cookie") ?? "";
  return cookie.split(";").some((part) => part.split("=")[0]?.trim() === SESSION_MARKER_COOKIE);
}

export type AdminCall<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; code: string; message: string };

function functionsBase(): string | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  return url ? `${url.replace(/\/+$/, "")}/functions/v1/` : null;
}

/**
 * Calls one admin Edge Function as the app's server.
 *
 * Never throws for a function-level failure: the caller gets a typed result, so
 * a 403 from the role matrix cannot be mistaken for a network error. Transport
 * failures become a 503 with the same shape.
 */
export async function callAdminFunction<T = unknown>(
  fn: string,
  init: {
    method?: "GET" | "POST" | "PATCH";
    query?: Record<string, string | number | null | undefined>;
    body?: unknown;
    token?: string | null;
    headers: Headers;
    timeoutMs?: number;
  }
): Promise<AdminCall<T>> {
  const base = functionsBase();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !serviceKey) {
    return {
      ok: false,
      status: 503,
      code: "configuration_error",
      message: "NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set on the server.",
    };
  }

  const url = new URL(`${base}${fn}`);
  for (const [key, value] of Object.entries(init.query ?? {})) {
    if (value !== null && value !== undefined && value !== "") url.searchParams.set(key, String(value));
  }

  const headers = new Headers({
    Authorization: `Bearer ${serviceKey}`,
    "x-admin-client-ip": clientAddress(init.headers),
    "x-admin-client-agent": (init.headers.get("user-agent") ?? "").slice(0, 512),
  });
  const country = clientCountry(init.headers);
  if (country) headers.set("x-admin-client-country", country);
  if (init.token) headers.set("x-admin-session", init.token);
  if (init.body !== undefined) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
      signal: AbortSignal.timeout(init.timeoutMs ?? 8000),
    });
  } catch (err) {
    console.error(`[admin/session] ${fn} unreachable:`, err);
    return { ok: false, status: 503, code: "unavailable", message: "The admin console is temporarily unavailable." };
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const body = (payload ?? {}) as { error?: string; code?: string };
    return {
      ok: false,
      status: response.status,
      code: body.code ?? "error",
      message: body.error ?? `The request failed (${response.status}).`,
    };
  }

  return { ok: true, status: response.status, data: payload as T };
}

export type VerifiedSession = { admin: AdminIdentity; session: SessionInfo };

/**
 * The request header the middleware hands to the app, and the reader for it.
 *
 * It exists so the admin layout can render the sidebar for a role without a
 * second round trip. It is a rendering hint and nothing more: every request the
 * console makes is authorized again by the Edge Function behind it.
 *
 * The middleware deletes any incoming header of this name before setting its
 * own, on every route, so a client cannot hand the app an identity.
 */
export const IDENTITY_HEADER = "x-admin-identity";

export function identityHeaderValue(admin: AdminIdentity): string {
  return JSON.stringify({
    id: admin.id,
    user_id: admin.user_id,
    email: admin.email,
    role: admin.role,
    totp_enabled: admin.totp_enabled,
    permissions: admin.permissions,
  });
}

/** The identity the middleware verified, or null. Never throws. */
export function readIdentity(headers: Headers): AdminIdentity | null {
  const raw = headers.get(IDENTITY_HEADER);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as AdminIdentity;
    if (typeof parsed?.id !== "string" || !Array.isArray(parsed.permissions)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Asks the Edge Function whether a token is still good.
 *
 * Used by the middleware (every /admin request) and by `requireAdmin` (the
 * legacy routes). A network failure is a 503, never a 200: an admin page that
 * renders because the check could not be made is worse than one that shows an
 * error.
 */
export async function verifyAdminSession(
  token: string | null,
  headers: Headers
): Promise<AdminCall<VerifiedSession>> {
  if (!token) {
    return { ok: false, status: 401, code: "no_session", message: "Sign in to the admin console." };
  }
  return callAdminFunction<VerifiedSession>("admin-verify-session", {
    method: "GET",
    token,
    headers,
    /* The middleware is on the critical path of every admin page. Six seconds
       is long enough for a cold isolate and short enough that a hung function
       does not hold a navigation open. */
    timeoutMs: 6000,
  });
}
