import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import * as SplashScreen from "expo-splash-screen";
import { COLORS, useStyles } from "@/lib/theme";
import { elapsedSinceLaunch, MAX_SPLASH_MS } from "@/lib/startup";
import { isRouteId } from "@/lib/notificationActionCore";

/** Only real DM routes qualify. This is a presentation choice, not auth. */
export function isDirectChatRoute(segments: readonly string[], rawId: unknown): boolean {
  const id = Array.isArray(rawId) ? rawId[0] : rawId;
  const chat = (segments.length === 1 && segments[0] === "conversation") ||
    (segments.length === 2 && segments[0] === "chat" && segments[1] === "[conversationId]");
  return chat && isRouteId(id);
}

/** A cold bubble needs the same session/runtime as the app, but never the
 * five-second launch choreography. Hide the OS splash only after this small
 * themed surface paints, then reveal the mounted route as soon as it is ready.
 * The transcript owns its cache/network loading; this surface never waits on it.
 */
export function ChatLaunchSurface({ ready, onComplete }: { ready: boolean; onComplete: () => void }) {
  const styles = useStyles(makeStyles);
  const [laidOut, setLaidOut] = useState(false);
  const hiddenNative = useRef(false);
  const completed = useRef(false);
  const hideNative = useCallback(() => {
    if (hiddenNative.current) return;
    hiddenNative.current = true;
    void SplashScreen.hideAsync().catch(() => {});
  }, []);
  const complete = useCallback(() => {
    if (completed.current) return;
    completed.current = true;
    hideNative();
    onComplete();
  }, [hideNative, onComplete]);
  useEffect(() => {
    if (ready && laidOut) complete();
  }, [ready, laidOut, complete]);
  useEffect(() => {
    const timer = setTimeout(complete, Math.max(0, MAX_SPLASH_MS - elapsedSinceLaunch()));
    return () => clearTimeout(timer);
  }, [complete]);
  return (
    <View
      style={styles.surface}
      onLayout={() => { hideNative(); setLaidOut(true); }}
      accessibilityLabel="Opening chat"
      accessibilityViewIsModal
    >
      <ActivityIndicator color={COLORS.cyan} />
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  surface: { flex: 1, backgroundColor: COLORS.background, alignItems: "center", justifyContent: "center" },
});
