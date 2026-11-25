import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MotionPresence } from "@/components/SpringModal";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LoadingImage } from "@/components/LoadingImage";
import React, { useEffect, useRef } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { SpringModal as Modal } from "@/components/SpringModal";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { COLORS } from "@/lib/theme";
import { useProtectedImage } from "@/lib/useProtectedImage";

/** WhatsApp-style full-screen view-once photo. Tap anywhere to close. */
export function PhotoViewer({
  uri,
  caption,
  onClose,
}: {
  uri: string | null;
  caption?: string | null;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const protection = useProtectedImage(Boolean(uri));
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    if (!uri) return;
    let closed = false;
    const closeOnce = () => { if (!closed) { closed = true; close.current(); } };
    const stop = AppState.addEventListener("change", state => { if (state !== "active") closeOnce(); });
    if (AppState.currentState !== "active") closeOnce();
    return () => stop.remove();
  }, [uri]);
  if (!uri) return <MotionPresence>{null}</MotionPresence>;

  return <MotionPresence>{(
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent presentationStyle="overFullScreen">
      <Pressable style={borderlessPopupStyle(styles.root)} onPress={onClose} accessibilityLabel="Close photo">
        <View style={borderlessPopupStyle([styles.top, { paddingTop: insets.top + 8 }])}>
          <Pressable onPress={onClose} hitSlop={12} style={borderlessPopupStyle(styles.close)} accessibilityLabel="Close">
            <Ionicons name="close" size={22} color="#FFFFFF" />
          </Pressable>
          <Text style={styles.hint}>View once</Text>
          <View style={borderlessPopupStyle(styles.close)} />
        </View>
        {protection.ready ? (
          <LoadingImage uri={uri} style={styles.image} contentFit="contain" cachePolicy="none" />
        ) : (
          <Text style={styles.hint}>{protection.error ? "Unable to protect this photo on this device." : "Securing photo…"}</Text>
        )}
        {caption ? <Text style={[styles.caption, { paddingBottom: insets.bottom + 16 }]}>{caption}</Text> : null}
      </Pressable>
    </Modal>
  )}</MotionPresence>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000000", justifyContent: "center" },
  top: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    zIndex: 2,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
  },
  close: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  hint: { color: "rgba(255,255,255,0.72)", fontSize: 13, fontWeight: "700" },
  image: { width: "100%", height: "78%" },
  caption: { color: "#FFFFFF", textAlign: "center", fontSize: 15, paddingHorizontal: 24, marginTop: 12 },
});

