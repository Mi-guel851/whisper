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
 * iOS ignores `experimentalBlurMethod` entirely (UIVisualEffectView), so one
 * constant serves both platforms.
 *
 * KNOWN DIMEZIS MANNERS (kept from the ban, still true, accepted by the
 * directive): the engine samples the activity's content root, so a BlurView
 * inside a separate native Modal window can only frost its own window — the
 * popup scrim below carries the frosted read there; and the sampling is
 * additive over whatever covers the window, which is why every glass surface
 * keeps its own themed fill + border under the blur instead of relying on the
 * blur alone for opacity.
 */

/** Both Android backends; the policy below picks the live one. */
export type BlurMethod = "none" | "dimezisBlurView";

/** The live backdrop-blur policy, per platform.
 *
 *  iOS keeps the real frost (UIVisualEffectView — it never samples a foreign
 *  root). Android is "none" as of the 2026-10-07 crash pass: expo-blur
 *  14.1.4's Android view anchors every BlurView to the activity root
 *  (expo/expo#37904), and on device that produced the Start-tap death and the
 *  intermittent "Whisper has stopped" dialogs on in-app screens that mount a
 *  BlurView inside a react-native-screens transition or a Modal. Note the
 *  prop alone cannot save Android: `ExpoBlurView.kt` runs `setupWith(rootView,
 *  …)` in the view's CONSTRUCTOR, before `experimentalBlurMethod` arrives, so
 *  the crash surface is the MOUNT, not the method. The mount gate lives in
 *  `lib/safeBlur.tsx`, wired app-wide through the `expo-blur` babel alias:
 *  when the effective method is "none" the native view is never constructed.
 *  The glass kit's fill + hairline + EdgeGlow keeps the material's read.
 *
 *  THE WAY BACK: on Expo SDK 54 (expo-blur **15.0.0**, the release that carries
 *  the expo/expo#37904 fix — per-screen sampling plus an explicit
 *  BlurTargetView) set this constant's android arm back to "dimezisBlurView"
 *  and delete the alias line from babel.config.js. Nothing else changes. */
export const BLUR_METHOD: BlurMethod = Platform.OS === "android" ? "none" : "dimezisBlurView";
export const SHEET_BLUR_METHOD = BLUR_METHOD;
export const POPUP_BLUR_METHOD = BLUR_METHOD;
export const MODAL_BLUR_METHOD = BLUR_METHOD;

/**
 * THE SIGNED-OUT SHELL'S POLICY — fill and rim, no frost.
 *
 * WHY THE AUTH CARDS ARE THE ONE PLACE WITHOUT REAL BLUR (2026-10-07)
 *
 * The installed Android build dies on the Start tap — the first frame of the
 * signed-out auth screens (report: welcome art → tap Start → "Whisper has
 * stopped"). Everything those screens draw has already been proven on the
 * device by the launch itself: `react-native-svg`, `expo-linear-gradient`,
 * core `Image`, Reanimated shared values, core `Animated`, AsyncStorage, the
 * native stack. The one native *view* whose first construction in the process
 * lands on that frame is expo-blur's `BlurView` with the Dimezis backend, and
 * this SDK's copy of it is the version that anchors every BlurView on the
 * **activity root**:
 *
 *   "The problem is that we need to configure a root for where the blur view
 *    should start capturing the view hierarchy… currently, we just pick the
 *    app's absolute root. However, when we are using react-native-screens, the
 *    root should much rather be the screen itself. Otherwise we are capturing
 *    the whole app including the screen transitions."
 *      — expo/expo#37904, which FIXED exactly this, in expo-blur **15.0.0**
 *
 * This app is on expo-blur 14.1.4 (Expo SDK 53), i.e. the version *without*
 * that fix. Sampling the app root from a BlurView that mounts while
 * `react-native-screens` is animating the incoming screen is the documented
 * way to hit the Dimezis engine's two fatal failure modes on the main thread
 * — `IllegalStateException: Recording currently in progress - missing
 * #endRecording() call?` (a nested display-list recording, because the root
 * is already being drawn into the transition) and
 * `IllegalArgumentException: Software rendering doesn't support drawRenderNode`
 * (RenderEffect drawn onto a software canvas) — and a fatal main-thread
 * exception is precisely the "app has stopped" dialog, not a JS red box.
 *
 * So the initial route after a cold, signed-out launch is built out of
 * surfaces the launch has already proven, and frost is a privilege of screens
 * the app can recover from. The glass does not go plain: the panel keeps its
 * fill, hairline border and the travelling `EdgeGlow` rim, which is what the
 * site's card reads as on a phone anyway — only the backdrop sample is gone.
 *
 * THE WAY BACK. On Expo SDK 54+ (expo-blur 15+) the Dimezis backend samples
 * the enclosing screen and takes an explicit `BlurTargetView`, which is the
 * shape this app wants: point the auth card's blur at the card's own screen.
 * When the SDK is upgraded, set this constant back to `BLUR_METHOD` and the
 * auth shell gets its frost back with no other change.
 */
export const AUTH_BLUR_METHOD: BlurMethod = "none";

/** Chrome tier: navbar, headers, sheets, auth cards — one or two per screen. */
export const BLUR_REDUCTION = 4;
/** List tier: surfaces that repeat inside a scroll (bubbles, rows, cards). */
export const BLUR_REDUCTION_LIST = 8;

/** Spread onto any `BlurView`: the live method plus a downsampling tier. */
export function blurProps(reduction: number = BLUR_REDUCTION): {
  experimentalBlurMethod: BlurMethod;
  blurReductionFactor: number;
} {
  return { experimentalBlurMethod: BLUR_METHOD, blurReductionFactor: reduction };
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
