import { router } from "expo-router";
import { useEffect, useSyncExternalStore } from "react";

import { callSession } from "@/lib/calls/callSession";
import { returnToTab } from "@/lib/navigationActions";

/**
 * Compatibility deep-link for callers that still address `/call`.
 *
 * The root CallSessionProvider is the only visual call owner. It is mounted
 * outside the route stack and presents its native transparent modal above
 * routes, drawers, sheets, and other app surfaces, so rendering a second
 * InCallSheet here would create two competing call controls. This route stays
 * resolvable for old links while the global provider owns the actual surface.
 */
export default function CallScreen() {
  const call = useSyncExternalStore(callSession.subscribe, callSession.getSnapshot);

  useEffect(() => {
    if (call.status !== "idle" && !call.minimized) return;
    /* A DEEP LINK WITH NOTHING BEHIND IT USED TO BLANK THE APP.
       This route renders `null` and exists only for old links. Reached cold
       (a notification from a build that still addressed `/call`, a shared
       link, a resumed intent) there is no history, so `router.back()` is a
       no-op and the user is left on an empty window with no way out. Go back
       when there is somewhere to go, otherwise land on the feed. */
    if (router.canGoBack()) router.back();
    /* `dismissTo` pops to the dock when it is underneath and pushes it
       when it is not, so this can never stack a second tab navigator. */
    else returnToTab("feed");
  }, [call.minimized, call.status]);

  return null;
}
