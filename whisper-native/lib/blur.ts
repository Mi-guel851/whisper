import type { StyleProp, ViewStyle } from "react-native";
import { Platform } from "react-native";

/**
 * Native blur policy — REAL FROSTED GLASS, EVERYWHERE (user directive,
 * 2026-10-06: "no card should be plain; the navbar must frost what scrolls
 * under it; scrolling must stay seamless and fast even with the thick blur").
 *
 * This deliberately reverses the 2026-09-28 ban recorded below. The ban was
 * written against the RenderScript backend; on Android 12+ expo-blur's native
 * view (`ExpoBlurView.kt`) uses `RenderEffectBlur` — the GPU-accelerated
 * `RenderEffect` pipeline — which is what makes live full-window frost
 * affordable on the phones this app targets. Android <12 still falls back to
 * RenderScript, so the downsampling knobs below double as the low-end lever.
 *
 * THE TWO KNOBS THAT KEEP SCROLLING FAST
 *
 *   `blurReductionFactor` — the native view divides the requested radius by
 *     this before blurring, i.e. it blurs a downsampled snapshot. 4 (chrome
 *     tier) is the expo default and reads thick; 8 (list tier) is the price
 *     we pay for surfaces that repeat inside a scroll — chat bubbles, inbox
 *     rows, cards in a list — where N visible BlurViews each re-sample the
 *     window on every frame.
 *   `intensity` — the requested radius. Chrome surfaces keep their 46–80
 *     brief values; repeating list surfaces stay ≤ the GLASS card intensity.
 *
 * iOS ignores `blurMethod` entirely (UIVisualEffectView), so one constant
 * serves both platforms.
 *
 * KNOWN DIMEZIS MANNERS: the engine samples the nearest screen root (or the
 * app content root when no react-native-screens Screen exists). A BlurView
 * inside a separate native Modal window can only frost that window — the popup
 * scrim below carries the frosted read there. Sampling is additive over what
 * covers the window, so every glass surface keeps its themed fill + border
 * under the blur instead of relying on the blur alone for opacity.
 */

/** Both Android backends; the policy below picks the live one. */
export type BlurMethod = "none" | "dimezisBlurView" | "dimezisBlurViewSdk31Plus";

/**
 * Live blur policy.
 *
 * SDK 54's expo-blur 15.0.8 fixed expo/expo#37904 by configuring after
 * attachment, removing the transition-time root capture that caused the SDK 53
 * launch crash. SDK 55 makes the Android sampling source explicit: every real
 * BlurView receives a valid BlurTargetView through `safeBlur`, while the tab
 * dock targets the active tab scene so scrolling content continues to frost
 * beneath it. iOS continues to use UIVisualEffectView.
 */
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

/** Spread onto any `BlurView`: the live method plus a downsampling tier. */
export function blurProps(reduction: number = BLUR_REDUCTION): {
  blurMethod: BlurMethod;
  blurReductionFactor: number;
} {
  return { blurMethod: BLUR_METHOD, blurReductionFactor: reduction };
}

/**
 * THE GLOBAL POPUP SCRIM — the dim every popup backdrop paints over its
 * BlurView. Inside a React Native Modal (a separate native window on Android)
 * the Dimezis engine can only sample its own window, so the scrim is what
 * makes the backdrop read as muted glass rather than clear pass-through; on
 * the main window it deepens the frost over bright content. Android keeps the
 * stronger dim, iOS lets the real cross-window blur do more of the work.
 */
export function popupScrim(isDark: boolean): string {
  if (Platform.OS === "android") {
    return isDark ? "rgba(2,2,10,0.72)" : "rgba(22,23,44,0.42)";
  }
  return isDark ? "rgba(2,2,10,0.56)" : "rgba(22,23,44,0.28)";
}

/**
 * The dim for IN-TREE context backdrops that sit over a real full-window
 * blur (the chat long-press menu). `popupScrim` is stronger on Android
 * because a Modal-window popup gets no real blur there; an in-tree overlay
 * does, on both platforms — so one gentle wash serves both, and the frost
 * underneath is what mutes the conversation, iOS-style.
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
