import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import React, { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { vibrate } from "@/lib/haptics";
import { COLORS, FILLS, GLASS, RADIUS, useStyles } from "@/lib/theme";

/** WhatsApp / TikTok-style reaction strip. Extra glyphs scroll off the right. */
export const REACTION_EMOJIS = ["😂", "❤️", "😭", "👍", "😠", "🤔", "😮", "🙏", "😍", "🔥"];

export const BUBBLE_STYLES: { id: string; label: string; colors: [string, string] }[] = [
  { id: "default", label: "Theme", colors: ["#8B5CF6", "#EC4899"] },
  { id: "violet", label: "Violet", colors: ["#8B5CF6", "#6D28D9"] },
  { id: "ocean", label: "Ocean", colors: ["#22D3EE", "#2563EB"] },
  { id: "rose", label: "Rose", colors: ["#EC4899", "#BE185D"] },
  { id: "night", label: "Night", colors: ["#312E81", "#1E1B4B"] },
];

/* Where the picked palette lives between launches. It sits next to
   BUBBLE_STYLES because the two only make sense together: the stored value is
   an id from that list, and the conversation screen validates it against the
   list before applying it. Versioned like the other local keys so a future
   change to the ids cannot resurrect a stale choice. */
export const BUBBLE_STYLE_KEY = "whisper:bubble-style:v1";

type Action = {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  danger?: boolean;
  onPress: () => void;
};

export function MessageActionMenu({
  visible,
  mine,
  pinned,
  canDelete,
  myEmoji,
  bubbleStyleId,
  onClose,
  onReact,
  onReply,
  onForward,
  onCopy,
  onPin,
  onBubbleStyle,
  onDelete,
}: {
  visible: boolean;
  mine: boolean;
  pinned: boolean;
  canDelete: boolean;
  myEmoji?: string | null;
  bubbleStyleId: string;
  onClose: () => void;
  onReact: (emoji: string) => void;
  onReply: () => void;
  onForward: () => void;
  onCopy: () => void;
  onPin: () => void;
  onBubbleStyle: (id: string) => void;
  onDelete: () => void;
}) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const progress = useSharedValue(0);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    if (visible) {
      setPaletteOpen(false);
      progress.value = withTiming(1, { duration: 180, easing: Easing.out(Easing.cubic) });
      return;
    }
    progress.value = withTiming(0, { duration: 140, easing: Easing.in(Easing.cubic) });
  }, [visible, progress]);

  const cardStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scale: 0.94 + progress.value * 0.06 }, { translateY: (1 - progress.value) * 10 }],
  }));

  if (!visible) return null;

  const actions: Action[] = [
    { key: "reply", label: "Reply", icon: "arrow-undo-outline", onPress: onReply },
    { key: "forward", label: "Forward", icon: "arrow-redo-outline", onPress: onForward },
    { key: "copy", label: "Copy", icon: "copy-outline", onPress: onCopy },
    { key: "pin", label: pinned ? "Unpin message" : "Pin message", icon: pinned ? "pin" : "pin-outline", onPress: onPin },
    { key: "bubble", label: "Bubble style", icon: "color-palette-outline", onPress: () => setPaletteOpen(true) },
    ...(canDelete
      ? [{ key: "delete", label: "Delete for me", icon: "trash-outline" as const, danger: true, onPress: onDelete }]
      : []),
  ];

  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose} statusBarTranslucent presentationStyle="overFullScreen">
      <View style={styles.root}>
        <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close message menu" />
        <Animated.View
          style={[
            styles.stack,
            cardStyle,
            {
              alignSelf: mine ? "flex-end" : "flex-start",
              paddingBottom: Math.max(insets.bottom, 12) + 8,
            },
          ]}
        >
          <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.emojiPill}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.emojiRow} bounces={false}>
              {REACTION_EMOJIS.map((emoji) => {
                const selected = myEmoji === emoji;
                return (
                  <Pressable
                    key={emoji}
                    onPress={() => {
                      vibrate("tap");
                      onReact(emoji);
                    }}
                    style={[styles.emojiHit, selected && styles.emojiSelected]}
                    accessibilityRole="button"
                    accessibilityLabel={`React ${emoji}`}
                  >
                    <Text style={styles.emoji}>{emoji}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </BlurView>

          <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.card}>
            {paletteOpen ? (
              <View>
                <Pressable onPress={() => setPaletteOpen(false)} style={styles.action} accessibilityRole="button">
                  <Ionicons name="chevron-back" size={20} color={COLORS.text} />
                  <Text style={styles.actionLabel}>Bubble style</Text>
                </Pressable>
                <View style={styles.paletteRow}>
                  {BUBBLE_STYLES.map((entry) => (
                    <Pressable
                      key={entry.id}
                      onPress={() => {
                        vibrate("tap");
                        onBubbleStyle(entry.id);
                      }}
                      style={[styles.swatchWrap, bubbleStyleId === entry.id && styles.swatchOn]}
                      accessibilityLabel={entry.label}
                    >
                      <View style={[styles.swatch, { backgroundColor: entry.colors[0] }]} />
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : (
              actions.map((action, index) => (
                <Pressable
                  key={action.key}
                  onPress={() => {
                    vibrate("tap");
                    action.onPress();
                  }}
                  style={[styles.action, index < actions.length - 1 && styles.actionRule]}
                  accessibilityRole="button"
                  accessibilityLabel={action.label}
                >
                  <Ionicons name={action.icon} size={20} color={action.danger ? COLORS.danger : COLORS.text} />
                  <Text style={[styles.actionLabel, action.danger && styles.danger]}>{action.label}</Text>
                </Pressable>
              ))
            )}
          </BlurView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, justifyContent: "flex-end" },
    scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(8,8,16,0.28)" },
    stack: { width: 252, maxWidth: "78%", gap: 10, paddingHorizontal: 16, zIndex: 2 },
    emojiPill: {
      borderRadius: RADIUS.pill,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: GLASS.background,
    },
    emojiRow: { paddingHorizontal: 8, paddingVertical: 8, gap: 4, alignItems: "center" },
    emojiHit: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
    },
    emojiSelected: { backgroundColor: FILLS[2] },
    emoji: { fontSize: 22 },
    card: {
      borderRadius: 22,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: GLASS.background,
    },
    action: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingHorizontal: 16,
    },
    actionRule: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: GLASS.border },
    actionLabel: { color: COLORS.text, fontSize: 16, fontWeight: "600" },
    danger: { color: COLORS.danger },
    paletteRow: { flexDirection: "row", gap: 10, paddingHorizontal: 16, paddingBottom: 16, paddingTop: 4 },
    swatchWrap: { padding: 3, borderRadius: 18, borderWidth: 2, borderColor: "transparent" },
    swatchOn: { borderColor: COLORS.purple },
    swatch: { width: 28, height: 28, borderRadius: 14 },
  });
