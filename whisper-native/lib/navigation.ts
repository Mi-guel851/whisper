/**
 * THE ROUTE IS THE TRUTH.
 *
 * The dock used to answer "which tab is active?" from its own navigator index
 * while the rest of the app answered it from memory. Two answers, two sources:
 * a nested screen, a legacy alias (`/app`, `/inbox`, `/profile`) or a redirect
 * could leave the highlight describing a screen that was no longer mounted,
 * and a fast double-tap could paint the old tab and the new one at once.
 *
 * This module is the single pure mapping from a route to a tab. The dock reads
 * the live route through `useSegments()`/`usePathname()` and calls
 * `activeTabFor`; nothing else keeps its own "active tab" state. Because the
 * function is pure and total, the mapping is testable without a device — see
 * `tests/navigation-highlight.test.mjs`.
 *
 * A route that is not a tab (a chat, a profile push, a modal) returns `null`,
 * which the dock treats as "the tab bar is not on screen": it never guesses,
 * so it can never show two active destinations.
 */

export const TAB_NAMES = ["feed", "discover", "dms", "notifications", "profile"] as const;

export type TabName = (typeof TAB_NAMES)[number];

/**
 * Legacy/root paths that resolve to a tab destination. These are the redirect
 * files in `app/` (`app/app.tsx`, `app/inbox.tsx`, `app/profile.tsx`,
 * `app/discover.tsx`) plus the plain tab segment names.
 */
const ROUTE_TO_TAB: Record<string, TabName> = {
  app: "feed",
  home: "feed",
  feed: "feed",
  discover: "discover",
  dms: "dms",
  inbox: "dms",
  notifications: "notifications",
  whispers: "notifications",
  profile: "profile",
};

/** Route groups (`(tabs)`, `(auth)`) are not destinations. */
function meaningfulSegments(segments: readonly string[]): string[] {
  return segments
    .filter((segment): segment is string => typeof segment === "string" && segment.length > 0)
    .filter((segment) => !segment.startsWith("("))
    .map((segment) => segment.replace(/\.(tsx|ts|jsx|js)$/, ""));
}

export function tabFromSegments(segments: readonly string[] | null | undefined): TabName | null {
  if (!segments || segments.length === 0) return null;
  const [first] = meaningfulSegments(segments);
  return first ? (ROUTE_TO_TAB[first] ?? null) : null;
}

export function tabFromPathname(pathname: string | null | undefined): TabName | null {
  if (!pathname) return null;
  return tabFromSegments(pathname.split("?")[0].split("#")[0].split("/"));
}

/**
 * The dock's one answer.
 *
 * The live pathname wins when it names a tab. The navigator's own route name is
 * only a fallback for the first frame after mount, before the router has
 * reported the URL, and for the imperceptible window during a transition. Both
 * inputs can only produce a tab that is actually one of ours — never an
 * arbitrary route — so an alias cannot leave a stale highlight behind.
 */
export function activeTabFor({
  pathname,
  navigatorTab,
}: {
  pathname?: string | null;
  navigatorTab?: string | null;
}): TabName | null {
  /* A real URL always decides. If it names a non-tab screen, the answer is
     "no tab" — falling back to the navigator's remembered tab here is exactly
     how a chat or a profile push left the inbox looking selected. The
     navigator is consulted only before the router has reported a URL (the
     first frame after mount). */
  if (typeof pathname === "string" && pathname.length > 0) {
    return tabFromPathname(pathname);
  }
  if (navigatorTab && (TAB_NAMES as readonly string[]).includes(navigatorTab)) {
    return navigatorTab as TabName;
  }
  return null;
}

/**
 * Whether a press on `target` would be a no-op.
 *
 * The dock consults this before it asks the navigator to move. A press on the
 * tab you are already on must not push, replace, or re-key anything — that is
 * what produced a flicker (and, in the old implementation, a second animated
 * indicator) when a user tapped their current tab.
 */
export function isTabPressNoop(active: TabName | null, target: TabName): boolean {
  return active === target;
}
