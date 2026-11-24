import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { StyleSheet } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { COLORS } from "@/lib/theme";
import { vibrate } from "@/lib/haptics";

type Props = {
  onPress: () => void;
  accessibilityLabel?: string;
  size?: number;
  color?: string;
};

/**
 * Minimal back button — just an arrow, no card, no circle, no rectangle.
 * Blends on both light and dark themes via COLORS.text.
 * Global replacement for all back controls per user request.
 */
export function BackButton({ onPress, accessibilityLabel = "Go back", size = 24, color }: Props) {
  return (
    <Pressable
      onPress={() => {
        onPress();
        requestAnimationFrame(() => { vibrate("tap"); });
      }}
      hitSlop={12}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.button, pressed && { opacity: 0.6 }]}
    >
      <Ionicons name="chevron-back" size={size} color={color ?? COLORS.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    padding: 6,
    marginLeft: -6,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "transparent",
  },
});

