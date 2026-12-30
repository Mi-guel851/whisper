import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { ActivityPane } from "@/components/ActivityPane";
import EmojiPanel from "@/components/chat/EmojiPanel";
import MyStickersPanel from "@/components/chat/MyStickersPanel";
import type { PendingPhotoPreview } from "@/components/chat/PhotoSendPreview";
import StickerPanel from "@/components/chat/StickerPanel";
import type { StickerDef } from "@/lib/chatMedia";
import { CHAT, COLORS, GRADIENT_COLORS, useStyles } from "@/lib/theme";

/**
 * The picker shell — a port of the web repo's `components/chat/MediaPicker.tsx`:
 * Emoji · Stickers · Created in one panel between the thread and the composer.
 *
 * Every tab mounts on first visit and stays mounted afterwards (hidden,
 * not unmounted): the dataset, recents, loaded packs and scroll positions
 * are the expensive parts, and none of them should be paid twice.
 */

export type MediaTab = "emoji" | "stickers" | "created";

const TABS: { id: MediaTab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { id: "emoji", label: "Emoji", icon: "happy-outline" },
  { id: "stickers", label: "Stickers", icon: "images-outline" },
  { id: "created", label: "Created", icon: "sparkles-outline" },
];

function hexSoft(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export default function MediaPicker({
  userId,
  onPickEmoji,
  onPickSticker,
  onSendOriginal,
  sendingMedia,
  showToast,
}: {
  userId: string;
  onPickEmoji: (emoji: string) => void;
  onPickSticker: (sticker: StickerDef) => void;
  /** Cutout fallback: the untouched photo goes to the normal photo-send flow. */
  onSendOriginal: (photo: PendingPhotoPreview) => void;
  sendingMedia: ReadonlySet<string>;
  showToast: (message: string) => void;
}) {
  const styles = useStyles(makeStyles);
  const [tab, setTab] = useState<MediaTab>("emoji");
  /* KEEP-ALIVE TABS. The header comment always promised the emoji tab
     "stays mounted once visited", but the conditional renders below
     unmounted it on every switch — so switching back paid a full remount
     (recents re-read, FlashList relayout, scroll/search state lost), and
     the sticker tabs paid their load cost on every visit. Panels now mount
     on first visit and stay mounted, hidden with display:none, exactly
     like the shell's own tab scenes. */
  /* All three tabs mount with the picker, which itself mounts at idle after
     the chat settles — so first switch to Stickers/Created pays nothing on
     the tap (it used to mount cold: storage reads + grid decode + fetch). */
  const [visited, setVisited] = useState<ReadonlySet<MediaTab>>(new Set(["emoji", "stickers", "created"]));
  const selectTab = (next: MediaTab) => {
    setTab(next);
    setVisited((current) => (current.has(next) ? current : new Set(current).add(next)));
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.tabBar} accessibilityRole="tablist">
        {TABS.map(({ id, label, icon }) => {
          const active = tab === id;
          return (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => selectTab(id)}
              style={[styles.tab, active && styles.tabActive]}
            >
              <Ionicons name={icon} size={15} color={active ? COLORS.purple : CHAT.meta} />
              <Text style={[styles.tabLabel, { color: active ? COLORS.purple : CHAT.meta }]}>{label}</Text>
              {active ? <View style={styles.tabUnderline} /> : null}
            </Pressable>
          );
        })}
      </View>

      {/* ActivityPane (absoluteFill + opacity), NOT display:none: display
          none drops the subtree from layout, so every switch re-measured
          and re-rendered the whole FlashList draw window. Panes stay laid
          out and decoded; switching is a composite toggle. */}
      <View style={styles.body}>
        {visited.has("emoji") ? (
          <ActivityPane active={tab === "emoji"} testID="media-emoji">
            <EmojiPanel onPick={onPickEmoji} />
          </ActivityPane>
        ) : null}
        {visited.has("stickers") ? (
          <ActivityPane active={tab === "stickers"} testID="media-stickers">
            <StickerPanel onPick={onPickSticker} sending={sendingMedia} />
          </ActivityPane>
        ) : null}
        {visited.has("created") ? (
          <ActivityPane active={tab === "created"} testID="media-created">
            <MyStickersPanel
              userId={userId}
              onPick={onPickSticker}
              sending={sendingMedia}
              showToast={showToast}
              onSendOriginal={onSendOriginal}
            />
          </ActivityPane>
        ) : null}
      </View>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    wrap: { flex: 1, minHeight: 0 },
    tabBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 6,
      borderBottomWidth: 1,
      borderBottomColor: CHAT.chromeBorder,
    },
    tab: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 6,
    },
    tabActive: { backgroundColor: hexSoft(COLORS.purple, 0.16) },
    tabLabel: { fontSize: 12, fontWeight: "700" },
    tabUnderline: {
      position: "absolute",
      left: 12,
      right: 12,
      bottom: -7,
      height: 2,
      borderRadius: 1,
      backgroundColor: GRADIENT_COLORS[1],
    },
    body: { flex: 1, minHeight: 0 },
  });
