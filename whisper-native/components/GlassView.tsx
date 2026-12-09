import React from "react";
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { BlurView } from "@/lib/safeBlur";
import { borderlessPopupStyle, usePopupChrome } from "@/lib/popupChrome";

/** A single chrome surface, never for recycled feed cards. */
export function GlassView({ children, style, intensity = 20, tint = "dark", borderRadius = 20, borderColor = "rgba(255,255,255,0.15)" }: {
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  intensity?: number;
  tint?: "dark" | "light" | "extraDark";
  borderRadius?: number;
  borderColor?: string;
}) {
  const popup = usePopupChrome();
  const frame = [styles.frame, { borderRadius, borderColor, backgroundColor: tint === "light" ? "rgba(240,240,245,0.6)" : "rgba(20,20,30,0.72)" }, style];
  return <BlurView allowLiveBlur intensity={intensity} tint={tint === "extraDark" ? "dark" : tint}
    style={popup ? borderlessPopupStyle(frame) : frame}>
    {children}
  </BlurView>;
}
const styles = StyleSheet.create({ frame: { overflow: "hidden", borderWidth: 1 } });
