import { router } from "expo-router";
import { useEffect, useSyncExternalStore } from "react";

import { callSession } from "@/lib/calls/callSession";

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
    if (call.status === "idle" || call.minimized) router.back();
  }, [call.minimized, call.status]);

  return null;
}
