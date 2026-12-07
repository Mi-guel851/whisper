import { NextResponse, type NextRequest } from "next/server";

import {
  CANONICAL_PUBLIC_ORIGIN,
  shouldRedirectToCanonical,
} from "@/shared/publicOrigins";
import {
  IDENTITY_HEADER,
  SESSION_IDLE_SECONDS,
  clearSessionCookieHeader,
  clearSessionMarkerCookieHeader,
  hasSessionMarker,
  identityHeaderValue,
  readSessionCookie,
  sessionCookieHeader,
  sessionMarkerCookieHeader,
  verifyAdminSession,
} from "@/lib/admin/session";
import {
  ADMIN_GATE_FALLBACK_PATH,
  ADMIN_LOGIN_LEGACY_PATH,
  ADMIN_LOGIN_PATH,
  mayOpen,
} from "@/lib/admin/routes";

/* ------------------------------------------------------------------------- *
 * THE /admin GATE
 *
 * Every /admin page requires a live admin session. The sign-in page is not
 * under /admin — it has its own address (ADMIN_LOGIN_PATH) — so there is no
 * page in the gated prefix that an unauthenticated visitor can render.
 * The check is one call to the `admin-verify-session` Edge Function, which is
 * the only thing in this product that knows what a session is — the session
 * table, the role matrix and the audit trail all live there, and a second
 * opinion here would be a second thing to get wrong.
 *
 * WHAT THIS DOES AND DOES NOT SECURE
 *
 * It keeps an unauthenticated visitor off every admin page, and a role out of
 * the pages it does not own. It does not secure any data: every request the
 * console makes goes back through the proxy to an Edge Function that checks
 * the session and the permission again. A page that renders is a page whose
 * session was valid a moment ago — nothing more.
 *
 * A visitor it cannot admit is sent to ADMIN_GATE_FALLBACK_PATH, never to the
 * sign-in page: the console does not advertise where to sign in. `/admin`
 * itself still answers (with that redirect), so the existence of an admin
 * area is not a secret. What is not advertised is the way in.
 *
 * The identity is passed to the app in `x-admin-identity` so the layout can
 * render the sidebar for the right role without another round trip. The header
 * is deleted on every request before it is set, so a client cannot supply one.
 * ------------------------------------------------------------------------- */
type AdminGate =
  | { kind: "pass" }
  | { kind: "redirect"; location: string; clearCookie?: boolean }
  | { kind: "identity"; value: string; cookies?: string[] };

/** Every path the console owns: the `/admin` pages and the sign-in page. */
function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/") || pathname === ADMIN_LOGIN_PATH;
}

async function adminGate(req: NextRequest): Promise<AdminGate> {
  const { pathname } = req.nextUrl;
  /* The sign-in page needs no session, so it sits outside `/admin` and the
     gate has no exception to make for it. Nothing else is public. */
  if (!isAdminPath(pathname) || pathname === ADMIN_LOGIN_PATH) return { kind: "pass" };

  const token = readSessionCookie(req.headers);
  const verified = await verifyAdminSession(token, req.headers);

  if (!verified.ok) {
    /* A neutral page, never the sign-in page: a redirect to the sign-in page
       would publish its address to everyone who types `/admin`. An admin who
       lands here knows where to sign in. Nothing about the console rides along
       — no `next`, no error code — because there is no page left to show it
       on, and a query string would only be something to read. */
    return { kind: "redirect", location: ADMIN_GATE_FALLBACK_PATH, clearCookie: verified.status === 401 };
  }

  const { admin, session } = verified.data;
  /* The sign-in page's old address. Signed in, there is nothing to sign in
     to, so the console is where they meant to be. Everyone else took the
     branch above and is on the neutral page. */
  if (pathname === ADMIN_LOGIN_LEGACY_PATH) return { kind: "redirect", location: "/admin" };
  if (!mayOpen(pathname, admin.permissions)) {
    const home = new URL("/admin", req.url);
    home.searchParams.set("denied", pathname);
    return { kind: "redirect", location: `${home.pathname}${home.search}` };
  }

  /* `admin_touch_session` moved the expiry forward. The cookie's own Max-Age
     was set at the last touch, so without this an admin who has been working
     for hours would be signed out by the browser mid-session. Only refreshed
     when the remaining life is visibly shorter than a fresh idle window, which
     keeps the common request from carrying a Set-Cookie. */
  const remainingSeconds = (new Date(session.expires_at).getTime() - Date.now()) / 1000;
  const refreshing = Boolean(token) && remainingSeconds < SESSION_IDLE_SECONDS - 90;
  const cookies: string[] = [];
  if (refreshing) cookies.push(sessionCookieHeader(token as string, session.expires_at));
  /* The marker is the cookie the page can see. Set it when the request did not
     carry one — a session that began before this existed, or a browser that
     dropped it — and keep it in step whenever the session cookie is refreshed. */
  if (refreshing || !hasSessionMarker(req.headers)) {
    cookies.push(sessionMarkerCookieHeader(session.expires_at));
  }

  return { kind: "identity", value: identityHeaderValue(admin), cookies: cookies.length ? cookies : undefined };
}

/* ------------------------------------------------------------------------- *
 * CANONICAL HOST REDIRECT
 *
 * `https://whi-sper.me` is the public identity; the Vercel hostname the app
 * shipped on is legacy. Two spellings are permanently redirected here:
 *
 *   whisper-anonymous.vercel.app   the old production hostname
 *   www.whi-sper.me                only if the operator adds the www domain
 *
 * WHAT IS DELIBERATELY NOT REDIRECTED
 *
 *   - `/api/*`. Older installed APKs have `EXPO_PUBLIC_API_BASE_URL` baked to
 *     the legacy host (the value is inlined at build time — it cannot be
 *     updated over the air for anyone who has not rebuilt) and the Paystack
 *     webhook may still be registered there. Redirecting a POST would either
 *     drop the body or turn a webhook delivery into a 308 Paystack does not
 *     follow. Those clients keep talking to the host they were built for.
 *   - anything that is not GET/HEAD, for the same reason: a permanent redirect
 *     of a POST is a lost request.
 *   - every other host. Vercel previews
 *     (`whisper-anonymous-git-<branch>.vercel.app`), localhost, E2B/Arena
 *     previews and staging must serve where they are.
 *
 * The pathname and query string are preserved exactly; 308 is the permanent
 * code that also keeps the method for the GET/HEAD traffic that is redirected.
 * `next.config.ts` intentionally declares no competing rule — one place owns
 * this decision.
 * ------------------------------------------------------------------------- */
function canonicalHostRedirect(req: NextRequest): NextResponse | null {
  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") return null;

  /* Behind Vercel/proxies the Host header is the address the visitor typed;
     `nextUrl.hostname` is derived from it. Trim the port and compare the bare
     host so `:443` cannot slip past. */
  const host = req.headers.get("host") ?? req.nextUrl.hostname;
  if (!shouldRedirectToCanonical(host)) return null;

  const { pathname, search } = req.nextUrl;
  if (pathname === "/api" || pathname.startsWith("/api/")) return null;

  const target = new URL(`${pathname}${search}`, CANONICAL_PUBLIC_ORIGIN);
  return NextResponse.redirect(target, 308);
}

/**
 * CSP measurement pass — Report-Only, on purpose.
 *
 * A strict `script-src` policy cannot be enforced the day it is written: it
 * needs a measured inventory of every script the app actually runs in the
 * field (Next runtime chunks, Paystack inline bootstrap, auth popups), and a
 * half-enforced policy that breaks checkout is worse than none. This
 * middleware emits the FULL intended policy with `Content-Security-Policy-
 * Report-Only`, and Next.js consumes the nonce from the request headers the
 * documented way (x-nonce → its inline scripts get the same nonce), so the
 * reports describe exactly what enforcement WOULD block.
 *
 * Flipping to enforcement (after reports are clean for a full deploy cycle)
 * is a one-word change in the header key below. The enforced subset that has
 * always applied (frame-ancestors/object-src/base-uri/form-action) lives in
 * next.config.ts headers() and is untouched — this adds to it, never
 * replaces it.
 */
export const config = {
  matcher: [
    /* Measure document loads and API responses; skip static chunks, images
       and the report sink itself (reports of reports would loop). */
    "/((?!api/csp-report|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|gif|webp|avif|ico|css|js|woff2?)$).*)",
  ],
};

const PAYSTACK = "https://js.paystack.co https://*.paystackimgs.com";

export async function middleware(req: NextRequest) {
  const canonical = canonicalHostRedirect(req);
  if (canonical) return canonical;

  const gate = await adminGate(req);
  if (gate.kind === "redirect") {
    const response = NextResponse.redirect(new URL(gate.location, req.url), 307);
    if (gate.clearCookie) {
      response.headers.append("Set-Cookie", clearSessionCookieHeader());
      response.headers.append("Set-Cookie", clearSessionMarkerCookieHeader());
    }
    return response;
  }

  const nonce =
    typeof crypto.randomUUID === "function"
      ? btoa(crypto.randomUUID()).replace(/=+$/g, "")
      : `${Date.now()}${Math.random()}`.replace(/\D/g, "");

  const policy = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https: ${PAYSTACK}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob: https:`,
    `font-src 'self' data:`,
    `connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.cloudinary.com https://api.paystack.co ${PAYSTACK}`,
    `frame-src 'self' https://*.paystack.com https://checkout.paystack.com https://accounts.google.com https://www.google.com`,
    `worker-src 'self' blob:`,
    `child-src 'self' blob:`,
    `media-src 'self' blob: data: https://*.supabase.co https://res.cloudinary.com`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    /* Report-only, but it should not cry wolf: a dev preview is legitimately
       framed by the sandbox shell, so the report tracks the same allowlist
       next.config.ts enforces (and stays 'none' in production). */
    process.env.NODE_ENV === "production"
      ? `frame-ancestors 'none'`
      : `frame-ancestors 'self' https://*.e2b.app https://*.arena.site`,
    `upgrade-insecure-requests`,
    `report-uri /api/csp-report`,
  ].join("; ");

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  /* Stripped on every route, not just /admin: a header a client can set on one
     path is a header some future reader on another path might trust. */
  requestHeaders.delete(IDENTITY_HEADER);
  if (gate.kind === "identity") requestHeaders.set(IDENTITY_HEADER, gate.value);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy-Report-Only", policy);
  if (gate.kind === "identity" && gate.cookies) {
    for (const cookie of gate.cookies) response.headers.append("Set-Cookie", cookie);
  }
  /* Admin pages are per-role and per-session. A shared cache must never hold
     one, and `private` keeps it out of intermediaries even when the response
     happens to look cacheable. The sign-in page gets the same treatment: it is
     not per-session, but it is not a page to cache or index either. */
  if (isAdminPath(req.nextUrl.pathname)) {
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
}
