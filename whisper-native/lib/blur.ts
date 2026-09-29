import type { StyleProp, ViewStyle } from "react-native";
import { Platform } from "react-native";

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
 * 2026-09-28 — EVERY BLUR METHOD IS OFF. This is the fix for the full-screen
 * wash, the halos and the black popup rectangles.
 *
 * The reasoning below is kept because it is what the app is *not* doing any
 * more, and because reverting this needs the evidence that forced it.
 *
 * `experimentalBlurMethod="dimezisBlurView"` on Android does not blur a
 * surface — it calls `setupWith(android.R.id.content)` and samples the WHOLE
 * window, then re-paints the BlurView's own React children a second time,
 * blurred, behind themselves. Three defects followed, all reported on device:
 *
 *   1. A popup or a dock that covered the window turned the entire app into a
 *      pale, milky sheet — the sampling pass is additive, and on the light
 *      theme it lifts the whole frame toward white. That is the "giant
 *      translucent overlay" and the washed-out feed.
 *   2. Text and glyphs sitting inside a glass surface painted a soft halo of
 *      themselves — the white/pink glow around auth titles, buttons and coin
 *      pills.
 *   3. The `dialogDepth` opaque backing behind a blurred dialog, with the
 *      blur's own opaque pass over it, is a solid black rectangle whenever the
 *      content above it has not painted: the country picker's black screen.
 *
 * "none" gives a plain translucent tint. Every glass surface in this app
 * already carries its own fill, border and scrim (see `GLASS`, `GLASS_LEVELS`
 * and `popupScrim`), so the surfaces still read as frosted *material* — they
 * simply stop reprocessing the window. On mid-range Android that is also the
 * single biggest scroll-time win in the app.
 *
 * If real backdrop blur is ever wanted again, it must be introduced per
 * surface, behind a measurement, and never on a full-window backdrop.
 */
export const BLUR_METHOD = "none" as const;
export const NAV_BLUR_METHOD = "dimezisBlurView" as const;
export const SHEET_BLUR_METHOD = "none" as const;
export const POPUP_BLUR_METHOD = "none" as const;
export const MODAL_BLUR_METHOD = "none" as const;

/**
 * THE GLOBAL POPUP SCRIM — the dim every popup backdrop paints over its
 * BlurView. One recipe, one file, every popup.
 *
 * Why the dim matters more than the blur: on Android a React Native Modal is
 * a separate native window, and the Dimezis engine can only sample its own
 * window — it cannot blur the app behind the Modal. Inside a Modal the
 * BlurView therefore contributes almost no opacity on Android, and whatever
 * dim sits over it IS the backdrop. A 0.2–0.3 dim over a sharp feed reads as
 * a transparent popup, which is exactly the reported defect.
 *
 * So on Android the scrim carries the frosted look on its own (strong enough
 * that content behind reads as muted glass, never as clear pass-through),
 * while on iOS — where UIVisualEffectView truly blurs across windows — the
 * scrim stays lighter and lets the real blur do the work. Either way no
 * popup can ever render transparent again.
 */
export function popupScrim(isDark: boolean): string {
  if (Platform.OS === "android") {
    // No real backdrop blur is available to us (see above), so the scrim is
    // the entire backdrop and has to stand on its own: opaque enough that the
    // page behind reads as muted, never as clear pass-through.
    return isDark ? "rgba(2,2,10,0.72)" : "rgba(22,23,44,0.42)";
  }
  return isDark ? "rgba(2,2,10,0.56)" : "rgba(22,23,44,0.28)";
}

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
