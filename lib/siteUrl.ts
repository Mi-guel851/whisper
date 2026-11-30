/**
 * THE WEB APP'S URL CONFIGURATION — one module, one set of origins.
 *
 * Everything that mints a public URL (metadata, canonical tags, Open Graph,
 * sitemap, robots, share sheets, clipboard, QR codes, payment callbacks) reads
 * its origin from here. Nothing hardcodes a host.
 *
 * THE SIX THINGS BEING KEPT APART
 *
 *   1. Public website origin   `siteOrigin()`      whi-sper.me (env-overridable)
 *   2. Application API origin  `apiOrigin()`       normally the same host: the
 *                                                  Next route handlers
 *                                                  (/api/*) ship in this app.
 *                                                  A native/API split install can
 *                                                  point it elsewhere with
 *                                                  NEXT_PUBLIC_API_ORIGIN.
 *   3. Supabase project URL    `supabaseOrigin()`  `<project>.supabase.co` —
 *                                                  infrastructure, NEVER the
 *                                                  custom domain.
 *   4. Auth callback URLs      `authCallbackUrl()` Supabase-managed
 *                                                  (`/auth/v1/callback`); the
 *                                                  site only supplies the final
 *                                                  `/complete-profile` hop.
 *   5. Media delivery          `mediaOrigins()`    Cloudinary + Supabase
 *                                                  Storage. Never rewritten.
 *   6. Internal infrastructure `infrastructureOrigins()` — Expo Updates, FCM,
 *                                                  TURN. Server/native only.
 *
 * The rule a future change has to keep: only #1 and #2 can ever be the custom
 * domain. Replacing a Supabase, Cloudinary, Expo or FCM URL with whi-sper.me
 * would not "finish the migration", it would take the app down.
 */

import {
  CANONICAL_PUBLIC_ORIGIN,
  parsePublicOrigin,
  rewriteLegacyHostsInText,
  rewriteToCanonicalOrigin,
  shouldRedirectToCanonical,
} from "@/shared/publicOrigins";

/**
 * The public website origin.
 *
 * `NEXT_PUBLIC_SITE_URL` is the existing convention (it predates this module
 * and is already set in Vercel/EAS by the operator); it wins when it is a
 * valid https origin. Anything else — unset, `javascript:`, a path, a
 * preview URL without https — falls back to the canonical production origin.
 * Failing closed matters: the fallback is what a social crawler reads.
 */
export function siteOrigin(): string {
  return parsePublicOrigin(process.env.NEXT_PUBLIC_SITE_URL) ?? CANONICAL_PUBLIC_ORIGIN;
}

/** Just the host, for cards that print `whi-sper.me` instead of a full URL. */
export function siteHost(): string {
  return new URL(siteOrigin()).hostname;
}

/**
 * The origin the app's own `/api/*` routes answer on.
 *
 * On the standard deployment this is the public origin (same Next app). The
 * separate variable exists so an install that serves the API from another host
 * does not have to also move its public site, and so the migration does not
 * couple two decisions that are actually independent.
 */
export function apiOrigin(): string {
  return (
    parsePublicOrigin(process.env.NEXT_PUBLIC_API_ORIGIN) ??
    parsePublicOrigin(process.env.NEXT_PUBLIC_SITE_URL) ??
    CANONICAL_PUBLIC_ORIGIN
  );
}

/** Supabase project URL — infrastructure, printed only where diagnostics need it. */
export function supabaseOrigin(): string | null {
  return parsePublicOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
}

/**
 * The Google/OAuth callback Supabase itself serves.
 *
 * This is the value registered in the Google Cloud console. It is NOT the
 * website: the site only supplies `redirectTo` targets (e.g.
 * `/complete-profile`) that Supabase validates against its redirect allowlist.
 */
export function authCallbackUrl(): string | null {
  const origin = supabaseOrigin();
  return origin ? `${origin}/auth/v1/callback` : null;
}

/** Media delivery hosts the app renders from. Never the public origin. */
export function mediaOrigins(): { cloudinary: string; supabaseStorage: string | null } {
  const supabase = supabaseOrigin();
  return {
    cloudinary: "https://res.cloudinary.com",
    supabaseStorage: supabase ? `${supabase}/storage/v1` : null,
  };
}

/** Update/FCM/TURN endpoints. Not user-visible and not part of the migration. */
export function infrastructureOrigins(): {
  expoUpdates: string;
  fcm: string;
} {
  return {
    expoUpdates: "https://u.expo.dev",
    fcm: "https://fcm.googleapis.com",
  };
}

/** An absolute URL on the public site for an app path. */
export function publicUrl(pathname: string): string {
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return `${siteOrigin()}${path}`;
}

/** The public profile / anonymous-message link for a username. */
export function publicProfileUrl(username: string): string {
  return publicUrl(`/u/${encodeURIComponent(username)}`);
}

/**
 * The origin a CLIENT should mint share links on.
 *
 * Inside the browser the honest answer is usually `window.location.origin`:
 * it is right on a Vercel preview, on localhost, and in the Capacitor WebView,
 * and deriving it means a preview never hands out production links by
 * accident. The one case that must NOT use it is the legacy production host —
 * a person who still has the old address open should share the new one, not
 * propagate the hostname being retired.
 *
 * Server-side (or during hydration before `window` exists) this returns the
 * configured/canonical origin.
 */
export function shareOrigin(): string {
  if (typeof window === "undefined" || !window.location?.origin) return siteOrigin();
  const current = window.location.origin;
  try {
    if (shouldRedirectToCanonical(new URL(current).hostname)) return siteOrigin();
  } catch {
    return siteOrigin();
  }
  return current;
}

/**
 * The origin an OAuth / email-confirmation `redirectTo` should name.
 *
 * Same rule as `shareOrigin()`: the current origin on a preview or localhost,
 * the canonical origin when the browser is on the retired host. Returning to
 * the retired host's `/complete-profile` would work — that page redirects — but
 * the session fragment and the user's next visit belong on the canonical
 * origin, and Supabase's allowlist should not have to keep a retired host alive
 * for new sign-ins.
 */
export function authRedirectOrigin(): string {
  return shareOrigin();
}

/** A shareable profile URL on the origin this client should use. */
export function shareProfileUrl(username: string): string {
  return `${shareOrigin()}/u/${encodeURIComponent(username)}`;
}

/** Normalise any public URL (including a legacy one) onto the canonical origin. */
export function canonicalizePublicUrl(value: string): string {
  return rewriteToCanonicalOrigin(value);
}

/** Rewrite legacy hosts embedded in already-composed copy (invites, answers). */
export function canonicalizePublicText(text: string): string {
  return rewriteLegacyHostsInText(text);
}
