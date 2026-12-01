/**
 * THE PUBLIC ORIGINS, IN ONE PLACE — shared by the Next.js web app and the
 * Expo native app.
 *
 * `https://whi-sper.me` is Whisper's canonical public identity. It is the
 * address that goes in a share sheet, a QR code, a canonical <link>, an Open
 * Graph tag, a sitemap, an email, or a Paystack callback. The Vercel hostname
 * this app shipped on (`https://whisper-anonymous.vercel.app`) is LEGACY: it
 * keeps serving so previously distributed links and older APKs do not break,
 * but nothing new is allowed to be minted there.
 *
 * WHY THIS IS A SHARED MODULE AND NOT AN ENV READ
 *
 *   - The web app reads `NEXT_PUBLIC_SITE_URL`; the native app reads
 *     `EXPO_PUBLIC_SITE_URL` / `EXPO_PUBLIC_API_BASE_URL`. The two build
 *     systems inline different variables at different times, and a value that
 *     is missing at build time is missing from the artifact forever (see
 *     whisper-native/scripts/check-env.mjs). The *fallback* therefore has to
 *     be identical on both sides, or a misconfigured build starts minting
 *     links for the wrong host.
 *   - Both apps also need to recognise an incoming legacy URL (a deep link, a
 *     pasted share link, a stored draft) and normalise it to the canonical
 *     origin. That rule must not drift between them.
 *
 * WHAT DELIBERATELY STAYS OUT OF HERE
 *
 *   Supabase (`https://<project>.supabase.co`), Cloudinary
 *   (`https://res.cloudinary.com`), Expo Updates (`https://u.expo.dev/...`),
 *   FCM (`https://fcm.googleapis.com`), DiceBear and the TURN servers are
 *   INFRASTRUCTURE endpoints. They are not the public website and must never
 *   be rewritten to whi-sper.me unless a separately configured and verified
 *   custom endpoint exists for them. `lib/siteUrl.ts` (web) and
 *   `whisper-native/lib/publicUrls.ts` (native) expose them separately so the
 *   two concepts cannot be confused.
 */

/** The canonical public origin. No trailing slash, always https. */
export const CANONICAL_PUBLIC_ORIGIN = "https://whi-sper.me";

/** The canonical public apex host. */
export const CANONICAL_PUBLIC_HOST = "whi-sper.me";

/**
 * `www` is configured in Vercel as a redirect to the apex, never as a second
 * canonical host. Both apps treat it as "the same site, wrong spelling".
 */
export const WWW_PUBLIC_HOST = "www.whi-sper.me";

/**
 * Origins that used to be public and must keep working.
 *
 * Shipping order matters: this list is what a redirect rule and an inbound
 * link normaliser both read. Adding an origin here means "keep answering it",
 * NOT "start using it". Removing one before every APK/QR/chat-history link has
 * aged out is what breaks a migration.
 */
export const LEGACY_PUBLIC_ORIGINS = [
  "https://whisper-anonymous.vercel.app",
] as const;

/** Bare hosts for the same set, for `Host:`-header comparisons. */
export const LEGACY_PUBLIC_HOSTS = [
  "whisper-anonymous.vercel.app",
] as const;

/** Lowercase a `Host:` value and drop a trailing dot / port. */
export function normalizeHost(host: string | null | undefined): string {
  if (!host) return "";
  return host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
}

/** True for the old Vercel hostname (any port, any case). */
export function isLegacyPublicHost(host: string | null | undefined): boolean {
  const normalized = normalizeHost(host);
  return (LEGACY_PUBLIC_HOSTS as readonly string[]).includes(normalized);
}

/** True for the apex canonical host. */
export function isCanonicalPublicHost(host: string | null | undefined): boolean {
  return normalizeHost(host) === CANONICAL_PUBLIC_HOST;
}

/** True for the `www` spelling of the canonical host. */
export function isWwwPublicHost(host: string | null | undefined): boolean {
  return normalizeHost(host) === WWW_PUBLIC_HOST;
}

/**
 * Whether a host should be permanently redirected to the canonical origin.
 *
 * Only the two known spellings are listed. A Vercel PREVIEW host
 * (`whisper-anonymous-git-branch-name.vercel.app`), a localhost dev server, an
 * Expo dev tunnel, an Arena/E2B preview host and every unrelated deployment
 * must keep serving where they are — redirecting those would break previews
 * and staging, which is exactly the failure mode this function exists to
 * prevent.
 */
export function shouldRedirectToCanonical(
  host: string | null | undefined
): boolean {
  return isLegacyPublicHost(host) || isWwwPublicHost(host);
}

/**
 * Rewrite a public URL onto the canonical origin, preserving its pathname,
 * query string and fragment byte for byte.
 *
 * Anything that is not a legacy/`www` public URL is returned unchanged, so this
 * is safe to run over arbitrary user text: a link to Cloudinary, to Paystack or
 * to a friend's blog is never touched. A value that does not parse is returned
 * as-is rather than dropped — a share must not lose its message because of a
 * normaliser.
 */
export function rewriteToCanonicalOrigin(value: string): string {
  if (typeof value !== "string" || !value) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return value;
  if (!shouldRedirectToCanonical(url.hostname)) return value;
  return `${CANONICAL_PUBLIC_ORIGIN}${url.pathname}${url.search}${url.hash}`;
}

/**
 * Escape every legacy/public spelling of a host inside a block of text.
 *
 * Used on user-facing copy that is already built (a share message, an invite,
 * a support answer) so an old link embedded in it migrates in place. Only the
 * exact host strings are replaced; everything else — including a `javascript:`
 * URL that happens to contain the word — is left alone.
 */
export function rewriteLegacyHostsInText(text: string): string {
  if (typeof text !== "string" || !text) return text;
  let out = text;
  for (const host of LEGACY_PUBLIC_HOSTS) {
    out = out.split(`https://${host}`).join(CANONICAL_PUBLIC_ORIGIN);
    out = out.split(`http://${host}`).join(CANONICAL_PUBLIC_ORIGIN);
    out = out.split(`//${host}`).join(`//${CANONICAL_PUBLIC_HOST}`);
  }
  out = out.split(`https://${WWW_PUBLIC_HOST}`).join(CANONICAL_PUBLIC_ORIGIN);
  out = out.split(`http://${WWW_PUBLIC_HOST}`).join(CANONICAL_PUBLIC_ORIGIN);
  return out;
}

/**
 * Validate an origin-shaped string (no path, no credentials, https only) and
 * return its normalised origin, or null.
 *
 * This is the single validation both apps use before trusting a configured
 * `*_SITE_URL`. An invalid value must FAIL CLOSED to the canonical origin —
 * never to `javascript:`, never to a path that would make `new URL()` emit a
 * relative Open Graph image.
 */
export function parsePublicOrigin(value: string | null | undefined): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:") return null;
    if (!url.hostname) return null;
    if (url.username || url.password) return null;
    if (url.port && url.port !== "443") return null;
    if (url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** A canonical absolute URL for an app path (`/u/name` → `https://whi-sper.me/u/name`). */
export function canonicalUrl(pathname: string): string {
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return `${CANONICAL_PUBLIC_ORIGIN}${path}`;
}
