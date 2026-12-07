import type { NextRequest } from "next/server";

import {
  callAdminFunction,
  clearSessionCookieHeader,
  clearSessionMarkerCookieHeader,
  readSessionCookie,
  sessionCookieHeader,
  sessionMarkerCookieHeader,
} from "@/lib/admin/session";

/**
 * The one door between the browser and the admin Edge Functions.
 *
 *   browser ──cookie──▶ this route ──x-admin-session──▶ supabase/functions/admin-*
 *
 * WHAT THIS ROUTE IS FOR
 *
 * The session token is in an httpOnly cookie. The browser cannot read it, so
 * the browser cannot call the functions itself — and that is the point: a
 * token in `localStorage` is a token a cross-site script can steal, and a
 * cookie sent cross-site is a token a cross-site request can ride. This route
 * reads the cookie, forwards the request, and passes the answer back.
 *
 * IT DOES NOT AUTHORIZE ANYTHING
 *
 * Every decision — is the session valid, does the role allow this, is the
 * budget exhausted — is made in `supabase/functions/_shared/adminAuth.ts`.
 * This route only decides which function may be called at all (the allowlist
 * below), and whether the request came from this site.
 *
 * CSRF
 *
 * Two independent checks, because either one alone has a gap:
 *
 *   1. A custom header. A cross-site form or image can send a POST, but it
 *      cannot set `x-whisper-console`; a cross-site `fetch` that sets it
 *      triggers a preflight this route never answers with CORS headers.
 *   2. The Origin, when present, must be this origin.
 *
 * The cookie is also `SameSite=Lax`, which already keeps it off cross-site
 * POSTs in every current browser.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The functions a browser may reach, by HTTP method. */
const ALLOWED: Record<string, Array<"GET" | "POST" | "PATCH">> = {
  "admin-login": ["POST"],
  "admin-verify-totp": ["POST"],
  "admin-setup-totp": ["POST"],
  "admin-logout": ["GET", "POST"],
  "admin-get-users": ["GET"],
  "admin-get-user-detail": ["GET"],
  "admin-ban-user": ["POST"],
  "admin-reset-password": ["POST"],
  "admin-delete-content": ["POST"],
  "admin-get-reports": ["GET"],
  "admin-resolve-report": ["POST"],
  "admin-create-announcement": ["POST"],
  "admin-adjust-coins": ["POST"],
  "admin-get-analytics": ["GET"],
  "admin-get-volume": ["GET"],
  "admin-get-audit-log": ["GET"],
  "admin-manage-admins": ["GET", "POST", "PATCH"],
  /* `admin-verify-session` is deliberately absent: the browser never needs to
     ask "am I signed in" — the middleware already did, and a page that has
     rendered is a page whose session was valid a moment ago. */
};

const CSRF_HEADER = "x-whisper-console";

function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) {
    /* No Origin on a same-origin GET is normal. On a write it means something
       that is not a browser form — or a very old one — so the custom header
       has to carry the check by itself. */
    return req.method === "GET" || req.method === "HEAD";
  }
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}

function refuse(message: string, status: number): Response {
  return Response.json({ error: message, code: "forbidden" }, { status, headers: { "Cache-Control": "no-store" } });
}

async function handle(req: NextRequest, fn: string): Promise<Response> {
  const methods = ALLOWED[fn];
  if (!methods) return refuse("Unknown admin endpoint.", 404);

  const method = req.method as "GET" | "POST" | "PATCH";
  if (!methods.includes(method)) {
    return Response.json(
      { error: `Use ${methods.join(" or ")}.`, code: "method_not_allowed" },
      { status: 405, headers: { Allow: methods.join(", "), "Cache-Control": "no-store" } }
    );
  }

  if (req.headers.get(CSRF_HEADER) !== "1" || !sameOrigin(req)) {
    return refuse("The admin console can only be used from this site.", 403);
  }

  let body: unknown;
  if (method !== "GET") {
    try {
      body = await req.json();
    } catch {
      return Response.json(
        { error: "That request did not come through properly.", code: "bad_request" },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }
  }

  const query: Record<string, string> = {};
  for (const [key, value] of req.nextUrl.searchParams) query[key] = value;

  const result = await callAdminFunction<Record<string, unknown>>(fn, {
    method,
    query,
    body,
    token: readSessionCookie(req.headers),
    headers: req.headers,
  });

  if (!result.ok) {
    /* A 401 from any function means the session is gone, whatever the function
       was doing. Clearing the cookie here means the next page load goes
       straight to the login screen instead of bouncing through the middleware. */
    if (result.status === 401) {
      const headers = new Headers({ "Cache-Control": "no-store" });
      headers.append("Set-Cookie", clearSessionCookieHeader());
      headers.append("Set-Cookie", clearSessionMarkerCookieHeader());
      return Response.json({ error: result.message, code: result.code }, { status: 401, headers });
    }
    return Response.json(
      { error: result.message, code: result.code },
      { status: result.status, headers: { "Cache-Control": "no-store" } }
    );
  }

  const payload = { ...result.data };

  /* A new session: the token goes into the cookie and never into the response
     body. The browser learns that it is signed in; it does not learn the
     credential. */
  const token = typeof payload.session_token === "string" ? payload.session_token : null;
  const expiresAt = typeof payload.expires_at === "string" ? payload.expires_at : null;
  delete payload.session_token;

  const headers = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  if (token && expiresAt) {
    headers.append("Set-Cookie", sessionCookieHeader(token, expiresAt));
    /* The marker goes out with the session, every time. Without it the page
       cannot tell that a session exists (the session cookie is httpOnly), and
       falls back to the older token-and-PIN transport. */
    headers.append("Set-Cookie", sessionMarkerCookieHeader(expiresAt));
  }

  /* Signing out of this session removes the cookie. Revoking every *other*
     session does not, and the function says which happened. */
  if (fn === "admin-logout" && method === "POST" && payload.signed_out === true) {
    headers.append("Set-Cookie", clearSessionCookieHeader());
    headers.append("Set-Cookie", clearSessionMarkerCookieHeader());
  }

  return Response.json(payload, { status: result.status, headers });
}

export async function GET(req: NextRequest, context: { params: Promise<{ fn: string }> }) {
  return handle(req, (await context.params).fn);
}

export async function POST(req: NextRequest, context: { params: Promise<{ fn: string }> }) {
  return handle(req, (await context.params).fn);
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ fn: string }> }) {
  return handle(req, (await context.params).fn);
}
