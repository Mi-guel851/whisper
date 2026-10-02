import { useEffect, useState } from "react";
import { Linking, Modal, Pressable, StyleSheet, Text, View } from "react-native";

import {
  markBackgroundPresencePrompted,
  openBatteryOptimizationSettings,
  shouldPromptBackgroundPresence,
} from "@/lib/backgroundPresence";
import { useSession } from "@/lib/session";
import { COLORS, useStyles } from "@/lib/theme";

/**
 * THE ALWAYS-ON ASK — once per install, after sign-in, never again.
 *
 * Android phones ship with battery management that kills backgrounded apps;
 * a killed Whisper cannot ring for a call or deliver a message until the next
 * cold start. WhatsApp solves this by being exempt from optimization, and
 * this prompt is the same deal, asked the way the platform intends: one
 * bottom sheet that walks the reader to the one switch, then stays out of
 * their way forever.
 */
export default function BackgroundPresencePrompt() {
  const styles = useStyles(makeStyles);
  const { userId } = useSession();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    /* After the session settles, not on the splash — an install prompt that
       races the sign-in reads as a bug. */
    const timer = setTimeout(() => {
      void shouldPromptBackgroundPresence().then((should) => {
        if (!cancelled && should) setVisible(true);
      });
    }, 4_000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [userId]);

  const dismiss = () => {
    void markBackgroundPresencePrompted();
    setVisible(false);
  };

  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={dismiss}>
      <Pressable style={styles.backdrop} accessibilityLabel="Dismiss" onPress={dismiss} />
      <View style={styles.sheet} pointerEvents="box-none">
        <View style={styles.card}>
          <Text style={styles.title}>Stay reachable in the background</Text>
          <Text style={styles.body}>
            Like WhatsApp, Whisper needs to run quietly in the background so calls ring and
            messages arrive instantly. Turn off battery optimization for Whisper — it keeps
            the app alive without noticeable battery use.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open battery settings"
            style={styles.primary}
            onPress={() => {
              void openBatteryOptimizationSettings();
              dismiss();
            }}
          >
            <Text style={styles.primaryLabel}>Open battery settings</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Maybe later"
            style={styles.secondary}
            onPress={dismiss}
          >
            <Text style={styles.secondaryLabel}>Maybe later</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open app notification settings"
            onPress={() => {
              void Linking.openSettings();
            }}
            hitSlop={8}
            style={styles.linkRow}
          >
            <Text style={styles.link}>App &amp; notification settings</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.55)" },
    sheet: { flex: 1, justifyContent: "flex-end", paddingBottom: 24 },
    card: {
      marginHorizontal: 16,
      borderRadius: 22,
      padding: 18,
      gap: 10,
      backgroundColor: COLORS.surfaceSolid,
      borderWidth: 1,
      borderColor: "rgba(127,127,127,0.18)",
    },
    title: { color: COLORS.text, fontSize: 17, fontWeight: "800" },
    body: { color: COLORS.muted, fontSize: 13.5, lineHeight: 19 },
    primary: {
      borderRadius: 14,
      paddingVertical: 12,
      alignItems: "center",
      backgroundColor: COLORS.purple,
    },
    primaryLabel: { color: "#FFFFFF", fontWeight: "800", fontSize: 14 },
    secondary: { borderRadius: 14, paddingVertical: 10, alignItems: "center" },
    secondaryLabel: { color: COLORS.muted, fontWeight: "700", fontSize: 13 },
    linkRow: { alignItems: "center", paddingVertical: 2 },
    link: { color: COLORS.purple, fontSize: 12, fontWeight: "700" },
  });
