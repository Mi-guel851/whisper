/**
 * INCOMING HTTPS LINKS → APP ROUTES.
 *
 * `expo-router` builds its linking config with `prefixes: []`. An
 * `https://whi-sper.me/…` URL handed to the app by Android App Links or iOS
 * Universal Links is therefore NOT a shape the router can match on its own:
 * without this file the intent opens the app and leaves it wherever it
 * already was. `+native-intent` is the supported hook for exactly this, and
 * it is called for both the cold-start URL (`initial: true`) and every
 * later link.
 *
 * The mapping itself lives in `shared/appLinkRouting.ts`
 * (`nativeRouteForWhisperUrl`), shared with LinkifiedText and the web
 * smart banner so the three cannot drift:
 *
 *   /post/<id>   → /whisper-detail?postId=<id>     (claimed)
 *   /chat/<id>   → /conversation?conversationId=<id> (claimed)
 *   /call/<id>   → /call?conversationId=<id>       (claimed)
 *   /u/<name>    → /u?username=<name>   (not claimed; stale/manual links)
 *   /people/<id> → /u?userId=<id>       (not claimed)
 *   /public-feed → /public-feed         (not claimed anymore)
 *   /creator, /official → official profile
 *
 * Query parameters are PRESERVED (answer/callId/caller prefetch, reply,
 * tracking) with sensitive keys (tokens, OAuth code) stripped — the old
 * mapping dropped the query for post/chat/call, losing exactly the params
 * a call link carries. Hosts are re-checked in the shared mapper: a
 * manually constructed intent for another host routes nowhere.
 */
import { nativeRouteForWhisperUrl } from "../../shared/appLinkRouting";

/** The expo-router path for an incoming link, or null to stay put. */
export function routeForIncomingUrl(raw: string): string | null {
  return nativeRouteForWhisperUrl(raw);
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
