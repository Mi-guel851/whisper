import { useLocalSearchParams, router } from "expo-router";
import { useEffect } from "react";

import { LoadingScreen } from "@/components/Screen";
import { stashPendingRing } from "@/lib/calls/pendingRing";
import { useSession } from "@/lib/session";

/**
 * Deterministic native call-intent target for notification taps.
 *
 * The call engine remains the only owner of signaling and authorization. This
 * route only persists the push payload long enough for the root provider to
 * consume it, then opens the conversation that owns the call.
 */
export default function CallIntentRoute() {
  const params = useLocalSearchParams<{
    conversationId?: string;
    callerId?: string;
    callId?: string;
    callerName?: string;
    callerAvatar?: string;
  }>();
  const { session, loading } = useSession();

  useEffect(() => {
    if (loading || !session || !params.conversationId) return;

    if (params.callerId) {
      void stashPendingRing({
        conversationId: params.conversationId,
        callerId: params.callerId,
        callId: params.callId || null,
        callerName: params.callerName || null,
        callerAvatar: params.callerAvatar || null,
      });
    }

    router.replace({ pathname: "/conversation", params: { conversationId: params.conversationId } });
  }, [loading, params, session]);

  return <LoadingScreen label="Connecting call" />;
}
