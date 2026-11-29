import React from "react";
import { type AccessibilityProps, type ColorValue, type StyleProp, type ViewStyle } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

/** One accessible spring press target on both platforms. RN owns release and
 * outside-cancellation semantics; navigation is committed only by onPress. */
export function TabPressTarget({ onPress, label, selected, style, pressedStyle, rippleColor, children }: {
  onPress: () => void;
  label: string;
  selected: boolean;
  style: StyleProp<ViewStyle>;
  pressedStyle: StyleProp<ViewStyle>;
  rippleColor: ColorValue;
  children: React.ReactElement<AccessibilityProps>;
}) {
  return <Pressable onPress={onPress} style={({ pressed }) => [style, pressed && pressedStyle]}
    accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected }}>
    {children}
  </Pressable>;
}
