import { router } from "expo-router";
import { useEffect, useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";

import { callSession } from "@/lib/calls/callSession";
import { useAnonName } from "@/lib/identity";
import { GLASS, useStyles } from "@/lib/theme";
import InCallSheet from "@/components/calls/InCallSheet";
import IncomingCallOverlay from "@/components/calls/IncomingCallOverlay";

/**
 * WHISPER NATIVE 3.0 — Dedicated Call Screen
 *
 * The route is deliberately thin: it resolves the peer's anonymous name and
 * hands the state to one of the two call surfaces. `InCallSheet` owns the
 * active/ringing UI (timer, mute, speaker, hang up) and `IncomingCallOverlay`
 * owns the accept/decline ring, so this screen has no call state of its own to
 * drift out of step with the session.
 *
 * The frosted veil is what makes a call read as a surface over the app rather
 * than a black page: full-bleed blur plus a dark wash, with the sheet's own
 * glass stacked on top.
 */

export default function CallScreen() {
  const styles = useStyles(makeStyles);
  const call = useSyncExternalStore(callSession.subscribe, callSession.getSnapshot);

  const peerId = call.peerId;
  const fallbackName = useAnonName(peerId);
  const name = call.peerName || fallbackName || "Anonymous Friend";
  const avatarUrl = call.peerAvatar;

  const status = call.status;

  /* The session ends the call for both sides; the screen follows it out rather
     than stranding the user on a dead surface. */
  useEffect(() => {
    if (status === "idle") router.back();
  }, [status]);

  if (status === "idle") return null;

  return (
    <View style={styles.root}>
      <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
      <View style={[StyleSheet.absoluteFill, styles.veil]} pointerEvents="none" />

      {status === "incoming" ? (
        <IncomingCallOverlay
          name={name}
          avatarUrl={avatarUrl}
          onAccept={() => callSession.accept()}
          onDecline={() => callSession.decline()}
        />
      ) : (
        <InCallSheet
          name={name}
          avatarUrl={avatarUrl}
          /* Narrowed by the branch above: everything left is a live call. */
          status={status}
          startedAt={call.startedAt}
          muted={call.muted}
          speakerSupported={call.speakerSupported}
          speakerOn={call.speakerOn}
          remoteStreamUrl={call.remoteStreamUrl}
          onToggleMute={() => callSession.toggleMute()}
          onToggleSpeaker={() => callSession.toggleSpeaker()}
          onHangUp={() => callSession.hangUp()}
          onMinimize={() => {
            callSession.setMinimized(true);
            router.back();
          }}
        />
      )}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: "#000000" },
    veil: { backgroundColor: "rgba(4,4,10,0.62)" },
  });
