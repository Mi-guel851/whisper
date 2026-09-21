import { router } from "expo-router";
import { useEffect, useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";

import InCallSheet from "@/components/calls/InCallSheet";
import { callSession } from "@/lib/calls/callSession";
import { generatedAvatarUrl, useAnonName } from "@/lib/identity";

/**
 * Dedicated deep-link call route.
 *
 * The root CallSessionProvider normally owns this surface so it survives
 * navigation. This route is the same source-of-truth shell for push/deep-link
 * entry, rather than reviving the old native-only incoming overlay.
 */
export default function CallScreen() {
  const call = useSyncExternalStore(callSession.subscribe, callSession.getSnapshot);
  const peerId = call.peerId;
  const fallbackName = useAnonName(peerId);
  const name = call.peerName || fallbackName || "Anonymous Friend";

  useEffect(() => {
    if (call.status === "idle") router.back();
  }, [call.status]);

  if (call.status === "idle") return null;

  return (
    <View style={styles.root}>
      <InCallSheet
        name={name}
        avatarUrl={call.peerAvatar ?? generatedAvatarUrl(peerId ?? "ghost")}
        status={call.status}
        startedAt={call.startedAt}
        muted={call.muted}
        speakerSupported={call.speakerSupported}
        speakerOn={call.speakerOn}
        onToggleMute={() => callSession.toggleMute()}
        onToggleSpeaker={() => void callSession.toggleSpeaker()}
        onSendMessage={() => {
          callSession.setMinimized(true);
          if (call.conversationId) {
            router.replace({
              pathname: "/conversation",
              params: {
                conversationId: call.conversationId,
                ...(call.peerId ? { otherId: call.peerId } : {}),
              },
            });
          }
        }}
        onHangUp={() => callSession.hangUp()}
        onAccept={() => void callSession.accept()}
        onDecline={() => callSession.decline()}
        onMinimize={() => {
          callSession.setMinimized(true);
          router.back();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000000" },
});
