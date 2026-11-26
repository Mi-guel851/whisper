import { borderlessPopupStyle } from "@/lib/popupChrome";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React, { useState } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { Sheet } from "@/components/Sheet";
import { vibrate } from "@/lib/haptics";
import { COLORS, FILLS, GLASS, RADIUS, useStyles } from "@/lib/theme";

export type FeedPostMenuItem = {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  danger?: boolean;
};

const COLS = 3;
const GAP = 10;

/**
 * Native counterpart of the web `FeedPostMenu`: a 3-column grid of tiles
 * (icon well + label) with a Cancel pill. Tile width is measured in pixels
 * so Android never packs five squeezed circles from a `%` flex wrap.
 */
export function FeedPostMenuSheet({
  visible,
  onClose,
  items,
}: {
  visible: boolean;
  onClose: () => void;
  items: FeedPostMenuItem[];
}) {
  const styles = useStyles(makeStyles);
  const { width: windowWidth } = useWindowDimensions();
  const estimated = Math.floor((Math.min(windowWidth - 36, 400) - 32 - GAP * (COLS - 1)) / COLS);
  const [tile, setTile] = useState(estimated);

  return (
    <Sheet visible={visible} onClose={onClose} showClose={false} scroll={false}>
      <View style={borderlessPopupStyle(styles.body)}>
        <View
          style={borderlessPopupStyle(styles.grid)}
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            if (w <= 0) return;
            const next = Math.floor((w - GAP * (COLS - 1)) / COLS);
            if (next !== tile) setTile(next);
          }}
        >
          {items.map((item) => (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              accessibilityLabel={item.label}
              onPress={() => {
                vibrate("tap");
                onClose();
                requestAnimationFrame(item.onPress);
              }}
              style={borderlessPopupStyle(({ pressed }) => [
                styles.item,
                { width: tile || undefined, flexGrow: tile ? 0 : 1, flexBasis: tile ? undefined : 0 },
                item.danger && styles.dangerItem,
                pressed && styles.pressed,
              ])}
            >
              <View style={borderlessPopupStyle([styles.icon, item.danger && styles.dangerIcon])}>
                <Ionicons
                  name={item.icon}
                  size={18}
                  color={item.danger ? COLORS.danger : COLORS.text}
                />
              </View>
              <Text style={[styles.label, item.danger && styles.dangerLabel]} numberOfLines={1}>
                {item.label}
              </Text>
            </Pressable>
          ))}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancel"
          onPress={onClose}
          style={borderlessPopupStyle(({ pressed }) => [styles.cancel, pressed && styles.pressed])}
        >
          <Text style={styles.cancelText}>Cancel</Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    body: { gap: 12, paddingTop: 2 },
    grid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: GAP,
      width: "100%",
    },
    item: {
      minHeight: 88,
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 6,
      paddingVertical: 12,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: FILLS[1],
    },
    icon: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: FILLS[2],
    },
    label: {
      color: COLORS.textSoft,
      fontSize: 11,
      lineHeight: 14,
      fontWeight: "700",
      textAlign: "center",
      width: "100%",
    },
    dangerItem: {
      borderColor: COLORS.danger,
      backgroundColor: COLORS.dangerSoft,
    },
    dangerIcon: { backgroundColor: COLORS.dangerSoft },
    dangerLabel: { color: COLORS.danger },
    cancel: {
      height: 46,
      borderRadius: RADIUS.pill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: FILLS[2],
      borderWidth: 1,
      borderColor: GLASS.border,
    },
    cancelText: { color: COLORS.text, fontSize: 13, fontWeight: "800" },
    pressed: { opacity: 0.78, transform: [{ scale: 0.97 }] },
  });

export default FeedPostMenuSheet;
