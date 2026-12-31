/**
 * INCOMING HTTPS LINKS → APP ROUTES.
 *
 * `expo-router` builds its linking config with `prefixes: []` (see
 * node_modules/expo-router/build/getLinkingConfig.js). An `https://whi-sper.me/…`
 * URL handed to the app by Android App Links or iOS Universal Links is therefore
 * NOT a shape the router can match on its own: without this file the intent
 * opens the app and leaves it wherever it already was. `+native-intent` is the
 * supported hook for exactly this, and it is called for both the cold-start URL
 * (`initial: true`) and every later link.
 *
 * WHAT IS MAPPED, AND WHY ONLY THAT
 *
 *   /post/<id>      a shared public post  → /whisper-detail?postId=<id>
 *   /creator        legacy console link   → /u?username=whisper (normal profile)
 *   /official       legacy official link  → /u?username=whisper (normal profile)
 *   /public-feed    the feed tab          → /public-feed
 *   /chat/<id>      a chat                → /conversation?conversationId=<id>
 *   /call/<id>      a ringing call        → /call (the provider owns the surface)
 *
 * Those are the paths the Android intent filter and the AASA document claim
 * (plugins/appLinkFilters.js, lib/appLinks.ts). Anything else — the whisper
 * page `/u/<name>`, a marketing page, a legal page — returns `null`, which
 * means "no redirection": the OS only delivered it because the user tapped a
 * link, and the app must not invent a screen for a route it does not have.
 *
 * WHY THE HOST IS CHECKED AGAIN
 *
 * The intent filter and the AASA file restrict delivery to our hosts, but a
 * custom-scheme link (`whisper://…`) or a manually constructed intent is not
 * bound by them. Re-checking the host means an `https://evil.example/post/<uuid>`
 * can never be routed into the app's own screens with our chrome around it.
 *
 * Ids are validated with the same UUID rule the notification actions use
 * (lib/notificationActionCore.ts): a malformed id opens nothing rather than a
 * detail screen that would query for the wrong row.
 */
import { isRouteId } from "@/lib/notificationActionCore";

import {
  CANONICAL_PUBLIC_HOST,
  LEGACY_PUBLIC_ORIGINS,
  WWW_PUBLIC_HOST,
} from "../../shared/publicOrigins";

const hostOf = (origin: string): string | null => {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return null;
  }
};

/** Every host this app may be addressed by: canonical, `www`, and the retired one. */
const ALLOWED_HOSTS = new Set<string>(
  [CANONICAL_PUBLIC_HOST, WWW_PUBLIC_HOST, ...LEGACY_PUBLIC_ORIGINS.map(hostOf)]
    .filter((host): host is string => Boolean(host))
    .map((host) => host.toLowerCase())
);

const POST_PATH = /^\/post\/([^/]+)\/?$/;
const CHAT_PATH = /^\/chat\/([^/]+)\/?$/;
const CALL_PATH = /^\/call\/[^/]+\/?$/;

/**
 * The expo-router path for an incoming link, or `null` when the app should stay
 * where it is. Pure, exported for the app-link tests.
 */
export function routeForIncomingUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    /* A bare path (already an app route) or a custom scheme — not ours to map. */
    return null;
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) return null;

  const post = POST_PATH.exec(url.pathname);
  if (post) {
    const id = safeDecode(post[1]);
    return id && isRouteId(id) ? `/whisper-detail?postId=${id}` : null;
  }

  const chat = CHAT_PATH.exec(url.pathname);
  if (chat) {
    const id = safeDecode(chat[1]);
    return id && isRouteId(id) ? `/conversation?conversationId=${id}` : null;
  }

  /* A call link carries no usable parameter: the ring arrives over signaling,
     and CallSessionProvider owns the only call surface. Resolving the route is
     what lets the provider show it (or return to the feed when idle). */
  if (CALL_PATH.test(url.pathname)) return "/call";

  /* The Creator Console is gone; its links (and the old official alias) land
     on the official account's ordinary profile. */
  if (
    url.pathname === "/creator" || url.pathname === "/creator/" ||
    url.pathname === "/official" || url.pathname === "/official/"
  ) {
    return "/u?username=whisper";
  }

  if (url.pathname === "/public-feed" || url.pathname === "/public-feed/") {
    return `/public-feed${url.search}`;
  }

  return null;
}

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/** expo-router's `+native-intent` contract. Returning the input = no redirect. */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    return routeForIncomingUrl(path) ?? path;
  } catch {
    /* Throwing here crashes the launch; the link simply does nothing. */
    return path;
  }
}
