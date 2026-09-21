import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Sheet } from "@/components/Sheet";
import { vibrate } from "@/lib/haptics";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";

export type FeedPostMenuItem = {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  danger?: boolean;
};

/** The three-column native counterpart of the web post-options grid. */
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

  return (
    <Sheet visible={visible} onClose={onClose}>
      <View style={styles.grid}>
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
            style={({ pressed }) => [
              styles.item,
              item.danger && styles.dangerItem,
              pressed && styles.pressed,
            ]}
          >
            <View style={[styles.icon, item.danger && styles.dangerIcon]}>
              <Ionicons
                name={item.icon}
                size={18}
                color={item.danger ? COLORS.danger : COLORS.textSoft}
              />
            </View>
            <Text style={[styles.label, item.danger && styles.dangerLabel]} numberOfLines={2}>
              {item.label}
            </Text>
          </Pressable>
        ))}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Cancel"
        onPress={onClose}
        style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}
      >
        <Text style={styles.cancelText}>Cancel</Text>
      </Pressable>
    </Sheet>
  );
}

const makeStyles = () => StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  item: {
    width: "30.5%",
    minHeight: 106,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 5,
    paddingVertical: 12,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: "rgba(255,255,255,0.055)",
  },
  icon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  label: { color: COLORS.textSoft, fontSize: 11, lineHeight: 14, fontWeight: "700", textAlign: "center" },
  dangerItem: { borderColor: "rgba(239,68,68,0.34)", backgroundColor: "rgba(86,19,29,0.18)" },
  dangerIcon: { backgroundColor: "rgba(239,68,68,0.16)" },
  dangerLabel: { color: COLORS.danger },
  cancel: {
    height: 48,
    marginTop: 12,
    borderRadius: RADIUS.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.08)",
    borderWidth: 1,
    borderColor: GLASS.border,
  },
  cancelText: { color: COLORS.text, fontSize: 13, fontWeight: "800" },
  pressed: { opacity: 0.72, transform: [{ scale: 0.97 }] },
});

export default FeedPostMenuSheet;
