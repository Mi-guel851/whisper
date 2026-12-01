/**
 * THE NATIVE APP'S URL CONFIGURATION — one module, one set of origins.
 *
 * Mirrors `lib/siteUrl.ts` on the web. The canonical public origin is
 * `https://whi-sper.me`; the legacy Vercel hostname is recognised so an old
 * link pasted into a share sheet or received as a deep link is normalised
 * instead of propagating.
 *
 * WHY THE FALLBACK IS CANONICAL HERE TOO
 *
 * `EXPO_PUBLIC_*` values are INLINED at build time (whisper-native/scripts/
 * check-env.mjs). An APK built before the migration carries the old host in its
 * bytes, and nothing can edit that afterwards. Every new build, and every read
 * path that finds no configured value, must therefore land on the canonical
 * origin — otherwise the next build quietly keeps minting old links.
 *
 * WHAT IS NOT HERE
 *
 *   EXPO_PUBLIC_SUPABASE_URL       `<project>.supabase.co` — infrastructure
 *   res.cloudinary.com             media delivery
 *   https://u.expo.dev/...         Expo Updates endpoint
 *   https://fcm.googleapis.com     push delivery
 *   stun:/turn: hosts              call ICE
 *
 * Those are endpoints, not the public website. Replacing any of them with the
 * custom domain would break the app rather than finish a migration.
 */

import {
  CANONICAL_PUBLIC_ORIGIN,
  parsePublicOrigin,
  rewriteLegacyHostsInText,
  rewriteToCanonicalOrigin,
} from "../../shared/publicOrigins";

/** The public website origin (configurable, canonical by default). */
export function siteUrl(): string {
  return (
    parsePublicOrigin(process.env.EXPO_PUBLIC_SITE_URL) ??
    parsePublicOrigin(process.env.EXPO_PUBLIC_API_BASE_URL) ??
    CANONICAL_PUBLIC_ORIGIN
  );
}

/**
 * The deployment serving `/api/*` (coin ledger, payment verification, link
 * previews, TURN credentials, AI proxy). Same host as the site on the standard
 * deployment; `EXPO_PUBLIC_API_BASE_URL` wins because it is the existing,
 * documented variable for this purpose.
 */
export function apiUrl(): string {
  return (
    parsePublicOrigin(process.env.EXPO_PUBLIC_API_BASE_URL) ??
    parsePublicOrigin(process.env.EXPO_PUBLIC_API_URL) ??
    parsePublicOrigin(process.env.EXPO_PUBLIC_SITE_URL) ??
    CANONICAL_PUBLIC_ORIGIN
  );
}

/** An absolute public URL for a site path. */
export function publicUrl(pathname: string): string {
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return `${siteUrl()}${path}`;
}

/** The user's public whisper link: `<site>/u/<username>`. */
export function publicProfileUrl(username: string | null | undefined): string | null {
  return username ? `${siteUrl()}/u/${encodeURIComponent(username)}` : null;
}

/** Just the host, for the `whi-sper.me/u/name` display form. */
export function publicHost(): string {
  try {
    return new URL(siteUrl()).hostname;
  } catch {
    return "whi-sper.me";
  }
}

/** The display form of a user's link, e.g. `whi-sper.me/u/name`. */
export function publicProfileLabel(username: string | null | undefined): string {
  return username ? `${publicHost()}/u/${username}` : "Set a username to get your link";
}

/** Normalise one URL onto the canonical origin (legacy → canonical). */
export function canonicalPublicUrl(value: string): string {
  return rewriteToCanonicalOrigin(value);
}

/** Normalise any legacy hosts embedded in composed copy (invites, answers). */
export function canonicalPublicText(text: string): string {
  return rewriteLegacyHostsInText(text);
}
