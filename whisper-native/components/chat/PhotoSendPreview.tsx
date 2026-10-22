import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Image } from "expo-image";
import { BlurView } from "expo-blur";
import React from "react";
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BLUR_METHOD } from "@/lib/blur";
import { ViewOnceMark } from "@/components/ViewOnceMark";
import { COLORS, GLASS, RADIUS } from "@/lib/theme";

export type PendingPhotoPreview = {
  uri: string;
  mimeType: string;
  fileName: string;
};

export function PhotoSendPreview({
  photo,
  caption,
  sending = false,
  coinCost,
  onChangeCaption,
  onClose,
  onSend,
}: {
  photo: PendingPhotoPreview | null;
  caption: string;
  sending?: boolean;
  coinCost: number;
  onChangeCaption: (value: string) => void;
  onClose: () => void;
  onSend: () => void;
}) {
  const insets = useSafeAreaInsets();
  if (!photo) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent presentationStyle="overFullScreen">
      <View style={styles.root}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close photo preview" />
        <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}> 
          <Pressable onPress={onClose} hitSlop={12} style={styles.iconButton} accessibilityLabel="Close photo preview">
            <Ionicons name="close" size={22} color="#FFFFFF" />
          </Pressable>
          <Text style={styles.topTitle}>Preview photo</Text>
          <View style={styles.iconButton} />
        </View>

        <View style={styles.imageWrap}>
          <Image source={{ uri: photo.uri }} style={styles.image} contentFit="contain" cachePolicy="memory" />
        </View>

        <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 18) }]}> 
          <BlurView intensity={90} tint={GLASS.tint} blurMethod={BLUR_METHOD} style={styles.sheet}>
            {/* Every chat photo is view-once; the sender is told so, with the
                same mark the recipient will see, before the Send tap. */}
            <View style={styles.onceChip}>
              <ViewOnceMark size={14} color="#FFFFFF" />
              <Text style={styles.onceChipText}>View once</Text>
            </View>
            <Text style={styles.captionLabel}>Caption</Text>
            <TextInput
              value={caption}
              onChangeText={onChangeCaption}
              placeholder="Add a caption…"
              placeholderTextColor="rgba(255,255,255,0.44)"
              multiline
              autoFocus
              keyboardAppearance="dark"
              style={styles.input}
            />
            <View style={styles.actions}>
              <Pressable onPress={onClose} style={styles.secondaryButton} accessibilityRole="button" accessibilityLabel="Cancel photo send">
                <Text style={styles.secondaryText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={onSend} disabled={sending} style={[styles.primaryButton, sending && styles.primaryDisabled]} accessibilityRole="button" accessibilityLabel={`Send photo, ${coinCost} coins`}>
                <Ionicons name={sending ? "hourglass-outline" : "arrow-up"} size={18} color="#FFFFFF" />
                <Text style={styles.primaryText}>{sending ? "Sending…" : `Send · ${coinCost} coins`}</Text>
              </Pressable>
            </View>
          </BlurView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  onceChip: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.14)", marginBottom: 10 },
  onceChipText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  root: { flex: 1, backgroundColor: "rgba(0,0,0,0.96)", justifyContent: "space-between" },
  topBar: {
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    zIndex: 2,
  },
  iconButton: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  topTitle: { color: "#FFFFFF", fontSize: 16, fontWeight: "800" },
  imageWrap: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 18, paddingTop: 12 },
  image: { width: "100%", height: "100%" },
  bottom: { paddingHorizontal: 14, paddingTop: 12 },
  sheet: {
    borderRadius: RADIUS.xl,
    padding: 14,
    gap: 12,
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: COLORS.surfaceSolid,
    overflow: "hidden",
  },
  captionLabel: { color: COLORS.subtle, fontSize: 11.5, fontWeight: "900", letterSpacing: 1, textTransform: "uppercase" },
  input: {
    minHeight: 72,
    maxHeight: 132,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: "rgba(255,255,255,0.06)",
    color: "#FFFFFF",
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    lineHeight: 21,
    textAlignVertical: "top",
  },
  actions: { flexDirection: "row", gap: 10 },
  secondaryButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: GLASS.border,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.card,
  },
  secondaryText: { color: COLORS.text, fontSize: 14, fontWeight: "800" },
  primaryButton: {
    flex: 1.35,
    minHeight: 48,
    borderRadius: RADIUS.pill,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 8,
    backgroundColor: COLORS.purple,
  },
  primaryDisabled: { opacity: 0.68 },
  primaryText: { color: "#FFFFFF", fontSize: 14, fontWeight: "900" },
});

export default PhotoSendPreview;
