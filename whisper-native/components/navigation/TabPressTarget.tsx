import React from "react";
import { Platform, Pressable, type AccessibilityProps, type ColorValue, type StyleProp, type ViewStyle } from "react-native";
import { RectButton } from "react-native-gesture-handler";

/** Android recognizes the press and draws its ripple natively, without a JS
 * pressed-state render. Routing still runs on JS; this does not hide a slow
 * destination behind a second navigation or activate on finger-down. */
export function TabPressTarget({ onPress, label, selected, style, pressedStyle, rippleColor, children }: {
  onPress: () => void;
  label: string;
  selected: boolean;
  style: StyleProp<ViewStyle>;
  pressedStyle: StyleProp<ViewStyle>;
  rippleColor: ColorValue;
  children: React.ReactElement<AccessibilityProps>;
}) {
  if (Platform.OS === "android") {
    return <RectButton style={style} rippleColor={rippleColor} touchSoundDisabled accessible={false}
      onPress={inside => { if (inside) onPress(); }}>
      {React.cloneElement(children, {
        accessible: true,
        accessibilityRole: "tab",
        accessibilityLabel: label,
        accessibilityState: { selected },
        accessibilityActions: [{ name: "activate" }],
        onAccessibilityAction: event => { if (event.nativeEvent.actionName === "activate") onPress(); },
      })}
    </RectButton>;
  }
  return <Pressable onPress={onPress} style={({ pressed }) => [style, pressed && pressedStyle]}
    accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected }}>
    {children}
  </Pressable>;
}
