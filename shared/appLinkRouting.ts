/**
 * APP-LINK ROUTING, IN ONE PLACE — shared by the Next.js web app (smart
 * banner, Capacitor shell handler) and the Expo native app (+native-intent,
 * LinkifiedText).
 *
 * THE CLAIMED SET IS DELIBERATELY NARROW (X-style)
 *
 * Only shared content that has a real native screen is claimed by the OS:
 * `/post/<id>`, `/chat/<id>`, `/call/<id>` (shared/appLinks.js, the single
 * source the Android manifests, the Expo prebuild plugin and the AASA
 * document all read). `/u/<name>`, `/public-feed`, `/people/<id>` and
 * `/notifications` stay on the web when tapped in a browser — browsing stays
 * browsing — and the web offers an "Open in app" banner there instead.
 *
 * TRADE-OFF, STATED PLAINLY
 *
 * On Android a verified App Link also intercepts a *full-page navigation*
 * from inside the browser itself (typing/pasting the URL, a plain
 * `window.location` jump, a non-SPA `<a href>` reload) to a claimed path:
 * the reader lands in the app, not the web page. That is inherent to
 * verified links (X accepts the same). The mitigations in this repo: web
 * in-app navigation to claimed paths uses the SPA router, never a plain
 * full navigation (guarded by tests/app-links.test.mjs), and the claimed
 * set is only the three shared-content prefixes, so ordinary browsing
 * surfaces are never hijacked.
 */
import appLinks from "./appLinks.js";

/* Host spellings mirrored from shared/publicOrigins.ts (guard-tested to
   match). Not imported: this module must stay loadable by plain Node
   --experimental-strip-types in tests, where extensionless TS imports
   do not resolve. */
const CANONICAL_PUBLIC_HOST = "whi-sper.me";
const CANONICAL_PUBLIC_ORIGIN = "https://whi-sper.me";
const WWW_PUBLIC_HOST = "www.whi-sper.me";
const LEGACY_PUBLIC_HOSTS = ["whisper-anonymous.vercel.app"] as const;

export const APP_LINK_HOST: string = appLinks.host;
export const APP_LINK_PACKAGE: string = appLinks.packageName;
/** The ONLY https path prefixes either binary claims. */
export const CLAIMED_PATH_PREFIXES: readonly string[] = appLinks.claimedPathPrefixes;
/** AASA components form: `/post/*` etc. */
export const CLAIMED_AASA_PATHS: readonly string[] = CLAIMED_PATH_PREFIXES.map(
  (prefix) => `${prefix}*`
);
export const AASA_EXCLUDED_PATHS: readonly string[] = appLinks.aasaExcludedPaths;

const ALLOWED_HOSTS = new Set<string>([
  CANONICAL_PUBLIC_HOST,
  WWW_PUBLIC_HOST,
  ...LEGACY_PUBLIC_HOSTS,
]);

const ROUTE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USERNAME = /^[a-z0-9_.]{3,24}$/i;

/** Query keys that must never be carried into an app route. */
const SENSITIVE_PARAMS = new Set([
  "access_token",
  "refresh_token",
  "code",
  "token",
  "password",
]);

export function isClaimedAppLinkPath(pathname: string): boolean {
  return CLAIMED_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/** Parse a Whisper web URL (canonical, www, or legacy host); else null. */
export function parseWhisperWebUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) return null;
  return url;
}

function safeParams(url: URL, drop: readonly string[] = []): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of url.searchParams) {
    if (SENSITIVE_PARAMS.has(key) || drop.includes(key)) continue;
    params.append(key, value);
  }
  return params;
}

function withQuery(path: string, params: URLSearchParams): string {
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

function segment(pathname: string, prefix: string): string | null {
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length).replace(/\/$/, "");
  if (!rest || rest.includes("/")) return null;
  try {
    return decodeURIComponent(rest);
  } catch {
    return null;
  }
}

/**
 * The Expo-router route for a Whisper web URL, or null when the native app
 * has no screen for it (the caller then opens the browser). Used by
 * +native-intent for claimed links AND by LinkifiedText for any whi-sper.me
 * link tapped inside the app — `/u/<name>` becomes the native profile, it
 * does not bounce out to the OS.
 */
export function nativeRouteForWhisperUrl(raw: string): string | null {
  const url = parseWhisperWebUrl(raw);
  if (!url) return null;
  const { pathname } = url;

  const postId = segment(pathname, "/post/");
  if (postId !== null) {
    if (!ROUTE_ID.test(postId)) return null;
    const params = safeParams(url, ["postId", "post"]);
    params.set("postId", postId);
    return withQuery("/whisper-detail", params);
  }

  const chatId = segment(pathname, "/chat/");
  if (chatId !== null) {
    if (!ROUTE_ID.test(chatId)) return null;
    const params = safeParams(url, ["conversationId"]);
    params.set("conversationId", chatId);
    return withQuery("/conversation", params);
  }

  const callId = segment(pathname, "/call/");
  if (callId !== null) {
    if (!ROUTE_ID.test(callId)) return null;
    /* The ring arrives over signaling and CallSessionProvider owns the only
       call surface; preserve the id + answer/caller params so nothing the
       link carried is silently dropped. */
    const params = safeParams(url, ["conversationId"]);
    params.set("conversationId", callId);
    return withQuery("/call", params);
  }

  const username = segment(pathname, "/u/");
  if (username !== null) {
    const clean = username.replace(/^@/, "").toLowerCase();
    if (!USERNAME.test(clean)) return null;
    const params = safeParams(url, ["username"]);
    params.set("username", clean);
    return withQuery("/u", params);
  }

  const profileId = segment(pathname, "/people/");
  if (profileId !== null) {
    if (!ROUTE_ID.test(profileId)) return null;
    const params = safeParams(url, ["userId"]);
    params.set("userId", profileId);
    return withQuery("/u", params);
  }

  if (pathname === "/public-feed" || pathname === "/public-feed/") {
    return withQuery("/public-feed", safeParams(url));
  }

  /* Legacy official/creator links land on the official account's profile. */
  if (
    pathname === "/creator" || pathname === "/creator/" ||
    pathname === "/official" || pathname === "/official/"
  ) {
    return "/u?username=whisper";
  }

  return null;
}

/**
 * The web route the Capacitor shell should open for an https URL the OS
 * delivered to it. Allowlist only: the claimed prefixes, plus the paths
 * OLD Capacitor builds claimed (`/u/`, `/public-feed`, `/notifications`) —
 * this handler ships with the website, so it rescues already-installed
 * shells whose manifest still claims them. Anything else returns null and
 * the shell stays where it is; an arbitrary https URL is never routed.
 */
export function capacitorRouteForHttpsUrl(raw: string): string | null {
  const url = parseWhisperWebUrl(raw);
  if (!url) return null;
  const { pathname } = url;

  for (const prefix of CLAIMED_PATH_PREFIXES) {
    const id = segment(pathname, prefix);
    if (id !== null) {
      if (!ROUTE_ID.test(id)) return null;
      return withQuery(`${prefix}${encodeURIComponent(id)}`, safeParams(url));
    }
  }

  for (const prefix of appLinks.legacyCapacitorPathPrefixes) {
    const name = segment(pathname, prefix);
    if (name !== null) {
      if (!USERNAME.test(name.replace(/^@/, ""))) return null;
      return withQuery(`${prefix}${encodeURIComponent(name)}`, safeParams(url));
    }
  }

  if ((appLinks.legacyCapacitorExactPaths as readonly string[]).includes(pathname)) {
    return withQuery(pathname, safeParams(url));
  }

  return null;
}

/* ------------------------------------------------------------------ */
/* Smart banner ("Open in app")                                        */
/* ------------------------------------------------------------------ */

export const BANNER_DISMISS_KEY = "whisper-open-in-app-dismissed-at";
export const BANNER_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export type MobilePlatform = "android" | "ios" | null;

export function mobilePlatform(userAgent: string): MobilePlatform {
  if (/android/i.test(userAgent)) return "android";
  if (/iphone|ipad|ipod/i.test(userAgent)) return "ios";
  return null;
}

export function isBannerEligiblePath(pathname: string): boolean {
  if ((appLinks.bannerExactPaths as readonly string[]).includes(pathname)) return true;
  return appLinks.bannerPathPrefixes.some((prefix) => pathname.startsWith(prefix));
}

export function isBannerSuppressedPath(pathname: string): boolean {
  return appLinks.bannerSuppressedPathPrefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix)
  );
}

export function shouldShowOpenInAppBanner(input: {
  pathname: string;
  userAgent: string;
  /** Inside the Capacitor shell the reader is already in the app. */
  isNativeShell: boolean;
  dismissedAt: number | null;
  now: number;
  cooldownMs?: number;
}): boolean {
  if (input.isNativeShell) return false;
  if (!mobilePlatform(input.userAgent)) return false;
  if (isBannerSuppressedPath(input.pathname)) return false;
  if (!isBannerEligiblePath(input.pathname)) return false;
  if (input.dismissedAt !== null) {
    const cooldown = input.cooldownMs ?? BANNER_COOLDOWN_MS;
    if (input.now - input.dismissedAt < cooldown) return false;
  }
  return true;
}

/**
 * The deep link the banner's button follows. No hijack: this only runs on
 * an explicit tap.
 *
 * Android: an `intent://` URL targeting the package, with
 * `S.browser_fallback_url` set to the store listing when configured, else
 * back to this very web page — so a phone without the app stays on the web
 * (or goes to the store the operator configured), never a dead end.
 *
 * iOS: the Expo custom scheme mapped to the native route for this page.
 * If the app is absent the scheme simply does nothing; the component then
 * falls back to the App Store URL when configured, else stays put.
 */
export function bannerDeepLink(input: {
  platform: Exclude<MobilePlatform, null>;
  pathname: string;
  search: string;
  storeUrl: string | null;
}): string {
  const webUrl = `${CANONICAL_PUBLIC_ORIGIN}${input.pathname}${input.search}`;
  if (input.platform === "android") {
    const fallback = encodeURIComponent(input.storeUrl ?? webUrl);
    return (
      `intent://${APP_LINK_HOST}${input.pathname}${input.search}` +
      `#Intent;scheme=https;package=${APP_LINK_PACKAGE};` +
      `S.browser_fallback_url=${fallback};end`
    );
  }
  const route = nativeRouteForWhisperUrl(webUrl);
  return route ? `whisper://${route.replace(/^\//, "")}` : "whisper://public-feed";
}
