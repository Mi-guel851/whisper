import type { StyleProp, ViewStyle } from "react-native";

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
/*
 * 2026-09-25: Android is back on "none". expo-blur 14's Dimezis path calls
 * `setupWith(android.R.id.content)` — it samples the WHOLE window, including
 * the BlurView's own React children. Every label, button, input and icon
 * placed inside a glass surface was therefore painted a second time, blurred,
 * right behind itself: the white/pink "glow" halos around auth titles, the
 * Google and Login buttons, the Settings coin pill and toggles. The web draws
 * these surfaces flat, and every glass surface here already carries its own
 * translucent fill, so the tint-only path matches the site.
 */
export const BLUR_METHOD = "none" as const;

/** Blur props merged into any BlurView's spread. */
export function blurProps(): { experimentalBlurMethod: "none" } {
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
