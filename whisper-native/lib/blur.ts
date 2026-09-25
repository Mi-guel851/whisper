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

/*
 * 2026-09-25, later the same day: the bottom nav opts back in, per-call.
 *
 * The dock's whole job is to sit over a scrolling timeline and hide it, and
 * with the Dimezis path off it does neither: the feed slid sharp behind the
 * bar, the system gesture strip the dock pads over went with it, and the
 * surface read as a bare translucent film instead of the solid black sheet it
 * had been. "none" is right for glass that carries its own copy (cards, auth,
 * sheets — the halos above); it is wrong for glass whose job is to eat the
 * content behind it.
 *
 * So `NAV_BLUR_METHOD` is what the two bottom docks — the tab bar and the
 * friends dock — pass to `experimentalBlurMethod`: the same "dimezisBlurView"
 * rendering they had before the global switch. The halo defect above is worst
 * on big bright glyphs over a light film; the dock's children are small icons
 * behind two dark layers (the dark tint and `GLASS.tabBar.bg`), where the
 * sampled self-copy lands as depth rather than as a glow — which is why this
 * bar read as solid black rather than haloed for as long as it ran.
 */
export const NAV_BLUR_METHOD = "dimezisBlurView" as const;

/**
 * Liquid glass for centered popups/modals.
 * Popups are small, centered, and sit above a dimmed backdrop — the self-copy
 * halo that plagued full-screen cards is invisible here because the content
 * behind the popup is already dimmed and blurred, and the popup's own children
 * are inset with padding. Using dimezis gives real backdrop blur, which is
 * what "liquid glass" means.
 */
export const SHEET_BLUR_METHOD = "dimezisBlurView" as const;
export const POPUP_BLUR_METHOD = "dimezisBlurView" as const;
export const MODAL_BLUR_METHOD = "dimezisBlurView" as const;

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
    return isDark ? "rgba(2,2,10,0.68)" : "rgba(22,23,44,0.52)";
  }
  return isDark ? "rgba(2,2,10,0.52)" : "rgba(22,23,44,0.30)";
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
