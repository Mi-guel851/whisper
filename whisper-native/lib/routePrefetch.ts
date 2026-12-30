import { router } from "expo-router";

/**
 * PRESS-IN ROUTE PREFETCH — the shell (and, where safe, the data) starts
 * loading the moment a finger lands, not when it lifts.
 *
 * A tap is two events: press-in, then press-out/onPress a beat later.
 * Starting `router.prefetch` on press-in gives the async route module and
 * its mount that beat for free, so the push transition animates a screen
 * that already exists instead of paying module-eval inside the slide.
 *
 * This module is deliberately light — expo-router and a Set — because it
 * is imported by pressables on hot surfaces (drawer rows, profile icons,
 * settings rows). The data half (friends roster, wallet) lives in
 * lib/dataWarm.ts and is reached by dynamic import, so wiring a press-in
 * never pulls the friends/coins data layer into a screen that did not
 * already have it.
 *
 * Shells are deduplicated per session: a route prefetched once stays
 * mounted behind the stack, so re-prefetching it is pure waste. Data
 * warming is NOT deduplicated here — lib/dataWarm.ts owns its TTL and
 * single-flight, and a stale roster should re-warm on a later press-in.
 */
const prefetchedShells = new Set<string>();

type PrefetchTarget = string | { pathname: string; params?: Record<string, string> };

function pathnameOf(target: PrefetchTarget): string {
  return typeof target === "string" ? target : target.pathname;
}

/** Prefetch one route shell, once per session. Safe to call on press-in. */
export function prefetchRouteShell(target: PrefetchTarget): void {
  const pathname = pathnameOf(target);
  if (prefetchedShells.has(pathname)) return;
  prefetchedShells.add(pathname);
  try {
    router.prefetch(target as Parameters<typeof router.prefetch>[0]);
  } catch {
    /* A router that does not know this route must not break the press.
       Forget the attempt so a later press may retry once navigation is up. */
    prefetchedShells.delete(pathname);
  }
}

/**
 * Press-in handler for a far-route icon/row: shell now, data where safe.
 * Only Friends and Coins warm data — they are the routes whose first
 * paint is a roster/wallet read, and both warms are TTL-bounded and
 * single-flight (lib/dataWarm.ts). Everything else is shell-only: warming
 * analytics/verification data would mean opening their realtime channels
 * for a screen the user may never visit.
 */
export function prefetchRouteOnPressIn(
  target: PrefetchTarget,
  userId?: string | null,
): void {
  prefetchRouteShell(target);
  const pathname = pathnameOf(target);
  if (!userId) return;
  if (pathname === "/friends") {
    void import("./dataWarm").then((warm) => warm.warmFriendsData(userId)).catch(() => undefined);
  } else if (pathname === "/coins") {
    void import("./dataWarm").then((warm) => warm.warmWalletData(userId)).catch(() => undefined);
  }
}
