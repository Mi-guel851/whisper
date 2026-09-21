import { Platform, type StyleProp, type ViewStyle } from "react-native";

/**
 * THE ONE BLUR METHOD, FOR EVERY GLASS SURFACE
 *
 * expo-blur renders real backdrop blur on Android too — but only after you opt
 * in with `experimentalBlurMethod="dimezisBlurView"`. The default (`"none"`)
 * ships a semi-transparent tint with no sampling of what is behind it, which is
 * exactly why the app could look flat while every screen carried a BlurView:
 * the glass was declared, never blurred.
 *
 * "dimezisBlurView" routes Android through the Dimezis BlurView — the same
 * engine WhatsApp-class apps use — at the cost of a GPU sampling pass per
 * surface. Keep blur surfaces bounded (cards, headers, bars — not whole
 * scrolling lists) and it holds 60fps on mid-range hardware.
 *
 * Native overrides the method per-call when a screen needs to; everything else
 * funnels through here so the behaviour is one decision, in one file.
 */
export const BLUR_METHOD = Platform.OS === "android" ? ("dimezisBlurView" as const) : ("none" as const);

/** Blur props merged into any BlurView's spread. */
export function blurProps(): { experimentalBlurMethod: "dimezisBlurView" | "none" } {
  return { experimentalBlurMethod: BLUR_METHOD };
}

type BlurStyle = {
  borderRadius?: number;
  overflow?: "hidden";
  borderWidth?: number;
  borderColor?: string;
};

/**
 * The standard glass frame: rounded, clipped, one hairline of light.
 * Pass it as `style={glassFrame(20)}` — or spread on top of it for padding and
 * layout, which is the common case.
 */
export function glassFrame(radius = 20, border = "rgba(255,255,255,0.13)"): StyleProp<ViewStyle> {
  const style: BlurStyle & ViewStyle = {
    borderRadius: radius,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: border,
  };
  return style;
}
