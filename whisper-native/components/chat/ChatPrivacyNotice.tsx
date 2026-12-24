import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MotionPresence } from "@/components/SpringModal";
import { PopupBackdrop } from "@/components/PopupBackdrop";
import { router } from "expo-router";
import { useState } from "react";
import { Keyboard, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { SpringModal as Modal } from "@/components/SpringModal";
import { popupShadow } from "@/lib/theme";

import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { CHAT_EXPIRY_COPY } from "../../../shared/chatExpiry";

const GOLD = "#FFD700";
const GOLD_SOFT = "rgba(255,215,0,0.80)";
const GOLD_WASH = "rgba(255,215,0,0.10)";
const GOLD_LINE = "rgba(255,215,0,0.12)";

/**
 * The trust chip shown once, at the start of a chat — not pinned over the thread.
 *
 * Same words, gold, and sheet as the web `ChatPrivacyNotice` and
 * `ChatPrivacyModal`: an opaque bar, then a centred lock card with the other
 * person's name, Learn More, and Got it.
 *
 * WHAT IT MAY AND MAY NOT SAY
 *
 * Chats are stored on Whisper's servers under access control, protected in
 * transit and at rest. They are not end-to-end encrypted, and this sheet used to
 * say so only here while the web sheet claimed the opposite — so the honest,
 * identical sentence now runs on both platforms, and neither disclaims nor
 * advertises E2EE.
 */
export function ChatPrivacyNotice({ recipientName }: { recipientName?: string | null }) {
  const [open, setOpen] = useState(false);
  const who = recipientName?.trim() || "this person";

  const show = () => {
    Keyboard.dismiss();
    setOpen(true);
  };
  const close = () => setOpen(false);
  const learnMore = () => {
    setOpen(false);
    router.push({ pathname: "/legal", params: { slug: "privacy" } });
  };

  return <MotionPresence>{(
    <>
      <Pressable
        onPress={show}
        accessibilityRole="button"
        accessibilityLabel="Private conversation. Tap to learn more"
        android_ripple={{ color: GOLD_LINE }}
        style={({ pressed }) => [styles.bar, pressed && styles.barPressed]}
      >
        <Ionicons name="lock-closed-outline" size={12} color={GOLD} />
        <Text style={styles.barText} numberOfLines={1}>
          <Text style={styles.barStrong}>Private conversation</Text>
          <Text style={styles.barSoft}> · Tap to learn more</Text>
        </Text>
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={close}
        statusBarTranslucent
        presentationStyle="overFullScreen"
      >
        <PopupBackdrop active={open} />
        <Pressable style={borderlessPopupStyle(styles.scrim)} onPress={close} accessibilityLabel="Dismiss privacy info">
          <View
            style={borderlessPopupStyle(styles.card)}
            onStartShouldSetResponder={() => true}
            accessibilityViewIsModal
            accessibilityRole="summary"
            accessibilityLabel={`Private conversation. You and ${who} can access this conversation. Messages are stored securely on Whisper's servers and on this device.`}
          >
            <Pressable
              onPress={close}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={borderlessPopupStyle(styles.close)}
            >
              <Ionicons name="close" size={16} color="rgba(255,255,255,0.60)" />
            </Pressable>

            <View style={borderlessPopupStyle(styles.lockCircle)}>
              <Ionicons name="lock-closed-outline" size={28} color={GOLD} />
            </View>

            <Text style={styles.title}>Private conversation</Text>
            <Text style={styles.body}>
              You and <Text style={styles.name}>{who}</Text> can access this conversation. Messages are stored securely on Whisper&apos;s servers and on this device, protected in transit and at rest.
            </Text>
            <Text style={styles.expiryNote}>{CHAT_EXPIRY_COPY.privacyNote}</Text>

            <Pressable
              onPress={learnMore}
              hitSlop={8}
              accessibilityRole="link"
              accessibilityLabel="Learn more about privacy"
              style={borderlessPopupStyle(({ pressed }) => [styles.learnMore, pressed && styles.learnMorePressed])}
            >
              <Text style={styles.learnMoreText}>Learn More</Text>
              <Ionicons name="open-outline" size={12} color={GOLD} />
            </Pressable>

            <Pressable
              onPress={close}
              accessibilityRole="button"
              accessibilityLabel="Got it"
              style={borderlessPopupStyle(({ pressed }) => [styles.gotIt, pressed && styles.gotItPressed])}
            >
              <Text style={styles.gotItText}>Got it</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
    </>
  )}</MotionPresence>;
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: "#1a1a1a",
    borderBottomWidth: 1,
    borderBottomColor: GOLD_LINE,
    overflow: "hidden",
  },
  barPressed: { opacity: 0.85 },
  barText: { flexShrink: 1, textAlign: "center" },
  barStrong: { color: GOLD, fontSize: 11, fontWeight: "600", letterSpacing: 0.2 },
  barSoft: { color: GOLD_SOFT, fontSize: 11, fontWeight: "400", letterSpacing: 0.2 },
  scrim: {
    flex: 1,
    backgroundColor: "transparent",
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  card: {
    width: "100%",
    maxWidth: 360,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    backgroundColor: "#0a0814",
    paddingHorizontal: 24,
    paddingTop: 28,
    paddingBottom: 22,
    alignItems: "center",
    ...popupShadow(),
  },
  close: {
    position: "absolute",
    top: 12,
    right: 12,
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  lockCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: GOLD_WASH,
    marginBottom: 16,
  },
  title: {
    color: "#FFFFFF",
    fontSize: 18,
    lineHeight: 24,
    fontWeight: "800",
    letterSpacing: -0.3,
    textAlign: "center",
  },
  body: {
    marginTop: 12,
    color: "rgba(255,255,255,0.80)",
    fontSize: 14,
    lineHeight: 21,
    fontWeight: "400",
    textAlign: "center",
  },
  name: { color: "#FFFFFF", fontWeight: "700" },
  expiryNote: {
    marginTop: 10,
    color: "rgba(255,255,255,0.60)",
    fontSize: 12,
    lineHeight: 18,
    textAlign: "center",
  },
  learnMore: {
    marginTop: 20,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  learnMorePressed: { opacity: 0.75 },
  learnMoreText: { color: GOLD, fontSize: 13, fontWeight: "700" },
  gotIt: {
    marginTop: 24,
    alignSelf: "stretch",
    minHeight: 48,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: GOLD,
  },
  gotItPressed: { opacity: 0.9 },
  gotItText: { color: "#000000", fontSize: 14, fontWeight: "800" },
});
