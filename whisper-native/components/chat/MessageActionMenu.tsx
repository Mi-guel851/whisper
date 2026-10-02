import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { BlurView } from "expo-blur";
import { POPUP_BLUR_METHOD, popupScrim } from "@/lib/blur";
import React, { useEffect, useState, type ReactNode } from "react";
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type ViewStyle } from "react-native";
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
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

/** The pressed bubble's rect, measured in window coordinates. */
export type MenuAnchor = { x: number; y: number; width: number; height: number };

type Action = {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  danger?: boolean;
  onPress: () => void;
};

/* Popover geometry, in dp. The emoji pill is the web pill drawn natively:
   36px glyph hits inside a BlurView capsule with 8dp of padding. */
const PILL_HEIGHT = 52;
const CARD_WIDTH = 252;
const ROW_HEIGHT = 48;
const GAP = 10;
const EDGE = 12;

/**
 * The chat's long-press context menu — the native take on the web chat's
 * `.chat-context-active` frame. Everything behind it is a full-bleed expo
 * BlurView plus a dim wash (the web's blur(3.5px) + opacity 0.5 on every
 * sibling); a sharp copy of the pressed bubble floats above the blur at the
 * exact coordinates the real row occupies, scaled 1.02 like the web's
 * `.chat-msg-focused`. The reaction pill sits just above the bubble (the
 * web's -top-16 pill) and the action card just below it, flipping upward
 * when the bottom edge would clip.
 */
export function MessageActionMenu({
  visible,
  mine,
  pinned,
  canDelete,
  canSaveSticker,
  myEmoji,
  bubbleStyleId,
  anchor,
  clone,
  onClose,
  onReact,
  onReply,
  onForward,
  onCopy,
  onPin,
  onBubbleStyle,
  onDeleteForMe,
  onDeleteForEveryone,
  onSaveSticker,
}: {
  visible: boolean;
  mine: boolean;
  pinned: boolean;
  /** Sender-only: whether "Delete for everyone" is offered. */
  canDelete: boolean;
  /** A received custom sticker can be copied into this user's collection. */
  canSaveSticker: boolean;
  onSaveSticker: () => void;
  myEmoji?: string | null;
  bubbleStyleId: string;
  /** Where the real bubble sits, in window coordinates. */
  anchor?: MenuAnchor | null;
  /** A static copy of the pressed bubble, rendered sharp above the blur. */
  clone?: ReactNode;
  onClose: () => void;
  onReact: (emoji: string) => void;
  onReply: () => void;
  onForward: () => void;
  onCopy: () => void;
  onPin: () => void;
  onBubbleStyle: (id: string) => void;
  /** Works for any message: hides it on this device only. */
  onDeleteForMe: () => void;
  /** The message leaves the conversation for both participants. */
  onDeleteForEveryone: () => void;
}) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const progress = useSharedValue(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mounted, setMounted] = useState(visible);

  useEffect(() => {
    if (visible) {
      setPaletteOpen(false);
      setMounted(true);
      progress.value = withTiming(1, { duration: 110, easing: Easing.out(Easing.cubic) });
      return;
    }
    /* Stay mounted for the fade-out — the menu used to vanish instantly. */
    progress.value = withTiming(0, { duration: 80, easing: Easing.in(Easing.cubic) }, (finished) => {
      if (finished) runOnJS(setMounted)(false);
    });
  }, [visible, progress]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value }));

  const popStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scale: 0.94 + progress.value * 0.06 }, { translateY: (1 - progress.value) * 10 }],
  }));

  /* The focused bubble's own entrance (web: scale 1.02 once focused). */
  const cloneStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 0.98 + progress.value * 0.04 }],
  }));

  if (!mounted) return null;

  const actions: Action[] = [
    { key: "reply", label: "Reply", icon: "arrow-undo-outline", onPress: onReply },
    { key: "forward", label: "Forward", icon: "arrow-redo-outline", onPress: onForward },
    ...(canSaveSticker
      ? [{ key: "save-sticker", label: "Save sticker", icon: "bookmark-outline" as const, onPress: onSaveSticker }]
      : []),
    { key: "copy", label: "Copy", icon: "copy-outline", onPress: onCopy },
    { key: "pin", label: pinned ? "Unpin message" : "Pin message", icon: pinned ? "pin" : "pin-outline", onPress: onPin },
    { key: "bubble", label: "Bubble style", icon: "color-palette-outline", onPress: () => setPaletteOpen(true) },
    { key: "delete-me", label: "Delete for me", icon: "trash-outline", danger: true, onPress: onDeleteForMe },
    ...(canDelete
      ? [{ key: "delete-everyone", label: "Delete for everyone", icon: "trash-bin-outline" as const, danger: true, onPress: onDeleteForEveryone }]
      : []),
  ];

  const pill = (
    <BlurView intensity={80} tint={GLASS.tint} experimentalBlurMethod={POPUP_BLUR_METHOD} style={styles.emojiPill}>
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
  );

  const card = (
    <BlurView intensity={80} tint={GLASS.tint} experimentalBlurMethod={POPUP_BLUR_METHOD} style={styles.card}>
      {paletteOpen ? (
        <View>
          <Pressable onPress={() => setPaletteOpen(false)} style={styles.action} accessibilityRole="button">
            <Ionicons name="chevron-back" size={20} color={COLORS.text} />
            <Text style={styles.actionLabel}>Bubble style</Text>
          </Pressable>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.paletteRow} bounces={false}>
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
                <Text style={styles.swatchLabel} numberOfLines={1}>{entry.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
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
  );

  /* Anchored layout: sharp bubble clone at its measured rect, pill above it,
     card below — flipping above when the bottom edge would clip. */
  const anchored = Boolean(anchor && clone);
  let cloneFrame: ViewStyle = {};
  let pillFrame: ViewStyle = {};
  let cardFrame: ViewStyle = {};

  if (anchored && anchor) {
    const topLimit = insets.top + 6;
    const bottomLimit = screenH - Math.max(insets.bottom, EDGE) - 8;
    const cardHeight = Math.min(actions.length, 8) * ROW_HEIGHT + 2;

    let pillTop = anchor.y - PILL_HEIGHT - 8;
    if (pillTop < topLimit) pillTop = topLimit;

    let cardTop = anchor.y + anchor.height + GAP;
    if (cardTop + cardHeight > bottomLimit) {
      /* No room below the bubble: the card parks above the pill. */
      cardTop = Math.max(topLimit, pillTop - GAP - cardHeight);
    }

    const cardLeft = Math.max(EDGE, Math.min(mine ? anchor.x + anchor.width - CARD_WIDTH : anchor.x, screenW - CARD_WIDTH - EDGE));
    const pillSide: ViewStyle = mine
      ? { right: screenW - anchor.x - anchor.width }
      : { left: Math.min(anchor.x, screenW - EDGE - 160) };

    cloneFrame = { left: anchor.x, top: anchor.y, width: anchor.width };
    pillFrame = { top: pillTop, ...pillSide };
    cardFrame = { top: cardTop, left: cardLeft, width: CARD_WIDTH };
  }

  return (
    <Modal transparent visible={mounted} animationType="none" onRequestClose={onClose} statusBarTranslucent presentationStyle="overFullScreen">
      <View style={styles.root}>
        {/* The context backdrop: expo-blur over the whole chat, then the dim.
            Everything interactive underneath stops existing for the touch
            system, which is the web's `pointer-events: none` on the chrome. */}
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, backdropStyle]}>
          <View style={[StyleSheet.absoluteFill, styles.scrimTint]} />
        </Animated.View>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close message menu" />

        {anchored && anchor ? (
          <>
            {/* The sharp bubble — the only thing left in focus once the
                backdrop blurs. The real row hides itself while this copy is
                up, so there is never a ghost under the clone. */}
            <Animated.View pointerEvents="none" style={[styles.clone, cloneFrame, cloneStyle]}>
              {clone}
            </Animated.View>
            <Animated.View style={[styles.pillAnchored, pillFrame, popStyle]}>{pill}</Animated.View>
            <Animated.View style={[styles.cardAnchored, cardFrame, popStyle]}>{card}</Animated.View>
          </>
        ) : (
          /* No measurement (e.g. an off-screen pin-bar tap): the pre-anchor
             bottom sheet behaviour is still a perfectly good menu. */
          <Animated.View
            style={[
              styles.stack,
              popStyle,
              { alignSelf: mine ? "flex-end" : "flex-start", paddingBottom: Math.max(insets.bottom, 12) + 8 },
            ]}
          >
            {pill}
            {card}
          </Animated.View>
        )}
      </View>
    </Modal>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, justifyContent: "flex-end" },
    /* the web context layer dims AND desaturates; blur + this wash is the
       closest native gets. */
    scrimTint: { backgroundColor: popupScrim(GLASS.tint === "dark") },
    stack: { width: CARD_WIDTH, maxWidth: "78%", gap: 10, paddingHorizontal: 16, zIndex: 2 },
    clone: { position: "absolute" },
    pillAnchored: { position: "absolute", maxWidth: "78%" },
    cardAnchored: { position: "absolute", maxWidth: "78%" },
    emojiPill: {
      borderRadius: RADIUS.pill,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.tint === "dark" ? "rgba(255,255,255,0.14)" : "rgba(22,23,44,0.12)",
      backgroundColor: COLORS.surfaceSolid,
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
    emoji: {
      fontSize: 22,
      fontFamily: Platform.OS === "android" ? "sans-serif" : undefined,
      includeFontPadding: true,
    },
    card: {
      borderRadius: 22,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.tint === "dark" ? "rgba(255,255,255,0.14)" : "rgba(22,23,44,0.12)",
      backgroundColor: COLORS.surfaceSolid,
    },
    action: {
      minHeight: ROW_HEIGHT,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingHorizontal: 16,
    },
    actionRule: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: GLASS.border },
    actionLabel: { color: COLORS.text, fontSize: 16, fontWeight: "600" },
    danger: { color: COLORS.danger },
    paletteRow: { flexDirection: "row", gap: 12, paddingHorizontal: 16, paddingBottom: 16, paddingTop: 8, alignItems: "center" },
    swatchWrap: { padding: 3, borderRadius: 18, borderWidth: 2, borderColor: "transparent", alignItems: "center", gap: 4, minWidth: 48 },
    swatchOn: { borderColor: COLORS.purple },
    swatch: { width: 32, height: 32, borderRadius: 16 },
    swatchLabel: { color: COLORS.muted, fontSize: 10, fontWeight: "600", textAlign: "center", marginTop: 2 },
  });
