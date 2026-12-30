import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MotionPresence } from "@/components/SpringModal";
import { LinearGradient } from "expo-linear-gradient";
import { PopupBackdrop } from "@/components/PopupBackdrop";
import { useCallPriority } from "@/lib/useCallPriority";
import { isIntroPromptPending, isTermsPromptOpen, subscribePromptState } from "@/lib/promptBus";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { SpringModal as Modal } from "@/components/SpringModal";

import {
  markBackgroundPresencePrompted,
  openBatteryOptimizationSettings,
  shouldPromptBackgroundPresence,
} from "@/lib/backgroundPresence";
import { useUserId } from "@/lib/session";
import { COLORS, GRADIENT_COLORS, GRADIENT_START, GRADIENT_END, useStyles } from "@/lib/theme";

/**
 * Optional OEM battery-settings guidance, once per install after sign-in.
 * FCM delivery is native and does not depend on keeping JS or a socket alive.
 * A manufacturer restriction can still delay delivery; exemption is no promise.
 */
export default function BackgroundPresencePrompt() {
  const callBusy = useCallPriority();
  const styles = useStyles(makeStyles);
  const userId = useUserId();
  const [visible, setVisible] = useState(false);
  /* First-open modals are strictly one at a time: this prompt used to mount
     behind/under the consent modal, and removing consent left the stacked
     native window uncomposited (blank black app). Yield to terms/intro. */
  const blocked = useSyncExternalStore(subscribePromptState, () => isTermsPromptOpen() || isIntroPromptPending(), () => false);

  useEffect(() => {
    if (!userId || blocked) return;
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
  }, [userId, blocked]);

  const dismiss = () => {
    void markBackgroundPresencePrompted();
    setVisible(false);
  };

  return <MotionPresence>{(
    <Modal transparent visible={visible && !callBusy && !blocked} animationType="fade" onRequestClose={dismiss}>
      <PopupBackdrop active={visible && !callBusy && !blocked} />
      <Pressable style={borderlessPopupStyle(styles.backdrop)} accessibilityLabel="Dismiss" onPress={dismiss} />
      <View style={borderlessPopupStyle(styles.sheet)} pointerEvents="box-none">
        <View style={borderlessPopupStyle(styles.card)}>
          <Text style={styles.title}>Stay reachable in the background</Text>
          <Text style={styles.body}>
            Some phones restrict background alerts. If calls or messages arrive late,
            review Whisper's battery settings and allow unrestricted background use.
            Android still controls delivery and battery usage.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open battery settings"
            style={borderlessPopupStyle(styles.primary)}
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
            style={borderlessPopupStyle(styles.secondary)}
            onPress={dismiss}
          >
            <LinearGradient pointerEvents="none" colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={borderlessPopupStyle(StyleSheet.absoluteFill)} />
            <Text style={styles.secondaryLabel}>Maybe later</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open app notification settings"
            onPress={() => {
              void Linking.openSettings();
            }}
            hitSlop={8}
            style={borderlessPopupStyle(styles.linkRow)}
          >
            <Text style={styles.link}>App &amp; notification settings</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  )}</MotionPresence>;
}

const makeStyles = () =>
  StyleSheet.create({
    backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "transparent" },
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
    primaryLabel: { color: COLORS.contrast, fontWeight: "800", fontSize: 14 },
    secondary: { overflow: "hidden", borderRadius: 14, paddingVertical: 10, alignItems: "center" },
    secondaryLabel: { color: COLORS.contrast, fontWeight: "700", fontSize: 13 },
    linkRow: { alignItems: "center", paddingVertical: 2 },
    link: { color: COLORS.purple, fontSize: 12, fontWeight: "700" },
  });

