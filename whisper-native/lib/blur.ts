import type { StyleProp, ViewStyle } from "react-native";

/** Shared blur policy. `safeBlur` samples the activity/scene with the
 * community native view. On Android below API 31 it uses a translucent
 * fallback; repeated list cards are kept out of the live-blur budget. */

/** The live-blur method name every call site and theme token passes. */
export type BlurMethod = "none" | "dimezisBlurView" | "dimezisBlurViewSdk31Plus";

/** Compatibility method names used by existing glass surfaces. */
export const BLUR_METHOD: BlurMethod = "dimezisBlurView";
export const SHEET_BLUR_METHOD = BLUR_METHOD;
export const POPUP_BLUR_METHOD = BLUR_METHOD;
export const MODAL_BLUR_METHOD = BLUR_METHOD;

/** Signed-out screens use the same live glass policy; the SDK 53-only
 *  no-blur workaround is no longer needed after the expo-blur 15 fix. */
export const AUTH_BLUR_METHOD: BlurMethod = BLUR_METHOD;

/** Chrome tier: navbar, headers, sheets, auth cards — one or two per screen. */
export const BLUR_REDUCTION = 4;
/** List tier: surfaces that repeat inside a scroll (bubbles, rows, cards). */
export const BLUR_REDUCTION_LIST = 8;

/** Spread onto any `BlurView`: the live method plus a radius-reduction tier. */
export function blurProps(reduction: number = BLUR_REDUCTION): {
  blurMethod: BlurMethod;
  blurReductionFactor: number;
} {
  return { blurMethod: BLUR_METHOD, blurReductionFactor: reduction };
}

/** Gentle wash above the single main-window popup blur. Dialog windows stay
 * transparent outside their opaque cards. Old Android devices use this wash
 * alone instead of the expensive RenderScript blur path. */
export function popupScrim(isDark: boolean): string {
  /* This rides on top of the native plate, which is already a low-alpha
     material. It used to be a second 24% film over a 30% plate over a 40%
     base — three translucent layers, which is the flat grey haze the report
     calls "a white dusty wash". A scrim exists to separate the popup from the
     page, and it cannot do that if the plate below it is already milky, so it
     is now only a faint tint on the stronger (dark) theme and nothing at all
     on the light one, where the plate + blur already read as glass. */
  return isDark ? "rgba(2,2,10,0.10)" : "transparent";
}

/**
 * The dim for IN-TREE context backdrops that sit over a real full-window
 * blur (the chat long-press menu). This overlay targets its own conversation
 * surface; native-window dialogs use the single PopupBackdropHost instead.
 * Both keep the underlying layout recognizable.
 */
export function contextScrim(isDark: boolean): string {
  /* 2026-10-27, device report: at 0.48 the dark wash plus the backdrop tint
     read as a BLACK WALL on Android — the conversation vanished behind the
     hold-menu instead of sitting defocused under it. The frost is supposed
     to mute the chat, not delete it: a reader must still see their text and
     sent bubbles, blurred. A third of the old dim keeps the pill and card
     legible while the transcript stays visible underneath. */
  return isDark ? "rgba(2,2,10,0.30)" : "rgba(22,23,44,0.16)";
}

type BlurStyle = {
  borderRadius?: number;
  overflow?: "hidden";
  borderWidth?: number;
  borderColor?: string;
};

/**
 * The standard glass frame: rounded, clipped, one hairline of light.
 * Pass it as `style={glassFrame(20)}` — or spread on top of a padding
 * style, which is the common case.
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
