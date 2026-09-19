import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, router } from "expo-router";
import React, { useEffect, useState, useSyncExternalStore } from "react";
import { View, StyleSheet, Text, Pressable, Platform } from "react-native";
import { BlurView } from "expo-blur";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callSession } from "@/lib/calls/callSession";
import { useAnonName } from "@/lib/identity";
import { COLORS, useStyles, GLASS, GRADIENT_COLORS } from "@/lib/theme";
import { Avatar } from "@/components/Avatar";
import InCallSheet from "@/components/calls/InCallSheet";
import IncomingCallOverlay from "@/components/calls/IncomingCallOverlay";

/**
 * WHISPER NATIVE 3.0 — Dedicated Call Screen
 * Replaces the intent handler with a full-featured premium call UI.
 */

export default function CallScreen() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const call = useSyncExternalStore(callSession.subscribe, callSession.getSnapshot);

  const peerId = call.peerId;
  const fallbackName = useAnonName(peerId);
  const name = call.peerName || fallbackName || "Anonymous Friend";
  const avatarUrl = call.peerAvatar;

  // Auto-exit if call becomes idle
  useEffect(() => {
    if (call.status === "idle") {
      router.back();
    }
  }, [call.status]);

  const onAccept = () => callSession.accept();
  const onDecline = () => callSession.decline();
  const onHangUp = () => callSession.hangUp();
  const onToggleMute = () => callSession.toggleMute();
  const onToggleSpeaker = () => callSession.toggleSpeaker();
  const onMinimize = () => {
      callSession.setMinimized(true);
      router.back();
  };

  if (call.status === "idle") return null;

  return (
    <View style={styles.root}>
      {call.status === "incoming" ? (
        <IncomingCallOverlay
            name={name}
            avatarUrl={avatarUrl}
            onAccept={onAccept}
            onDecline={onDecline}
        />
      ) : (
        <InCallSheet
          name={name}
          avatarUrl={avatarUrl}
          status={call.status as any}
          startedAt={call.startedAt}
          muted={call.muted}
          speakerSupported={call.speakerSupported}
          speakerOn={call.speakerOn}
          remoteStreamUrl={call.remoteStreamUrl}
          onToggleMute={onToggleMute}
          onToggleSpeaker={onToggleSpeaker}
          onHangUp={onHangUp}
          onMinimize={onMinimize}
        />
      )}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#000000",
  },
});
