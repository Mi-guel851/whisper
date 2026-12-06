/**
 * NATIVE BLUR — the JS surface of the app's own blur view.
 *
 * WHY THIS EXISTS
 *
 * `expo-blur` on Android draws its frost by sampling the window into a bitmap
 * and running RenderScript over it (the Dimezis `BlurView` library). That path
 * copies pixels, allocates bitmaps and does work per frame per surface — with
 * a dock, a header and a sheet on screen at once it is the single most
 * expensive thing the app was doing.
 *
 * This component fronts a view written for this app (see
 * `plugins/withWhisperNativeChrome.js`):
 *
 *   Android  `NativeBlurView.kt`
 *            `RenderEffect.createBlurEffect()` on the view and on every child
 *            (API 31+). That is the platform's own GPU blur: it runs on the
 *            render thread, it needs no snapshot, no bitmap and no JS, and it
 *            re-blurs what is behind the view every frame for free. Below API
 *            31 there is no such effect, so the native view draws the solid
 *            translucent material instead — the same pixels the design already
 *            falls back to, at zero cost. There is deliberately no software
 *            blur.
 *
 *   iOS      `NativeBlurView.m` wraps a `UIVisualEffectView` with a
 *            `UIBlurEffect` material — the same view iOS itself uses for its
 *            chrome. `blurRadius` cannot tune a `UIBlurEffect` (Apple keeps the
 *            material's own radius), so it chooses the material family and the
 *            tint picks light/dark.
 *
 * WHAT IS *NOT* HERE
 *
 * No `expo-blur` import, no Babel alias, no blur-target registry. A
 * `RenderEffect` blurs whatever is behind the view in the same window; there is
 * no snapshot source to hand it, so the whole `BlurTargetView` plumbing the
 * app needed for expo-blur is gone.
 *
 * THE API IS THE OLD ONE ON PURPOSE
 *
 * `intensity`, `tint`, `blurReductionFactor` and `blurMethod` still type-check
 * so every existing call site keeps working unchanged; they are interpreted by
 * the native view rather than ignored:
 *
 *   intensity            the requested blur radius (0–100, as expo-blur's scale)
 *   blurReductionFactor  divides the radius for surfaces that repeat in a list
 *   blurMethod           "none" renders the tint and skips the GPU effect
 *   tint                 "dark" | "light" | "default" material family
 */
import React from "react";
import {
  Platform,
  requireNativeComponent,
  StyleSheet,
  UIManager,
  View,
  type ColorValue,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from "react-native";

/** The name the Kotlin/iOS view manager registers under. */
const NATIVE_NAME = "NativeBlurView";

export type NativeBlurTint = "dark" | "light" | "default" | string;
export type NativeBlurMethod = "none" | "dimezisBlurView" | "dimezisBlurViewSdk31Plus" | string;

export type NativeBlurViewProps = ViewProps & {
  /** Requested blur radius, expo-blur's 0–100 scale. */
  intensity?: number;
  tint?: NativeBlurTint;
  /**
   * Divides `intensity` inside the native view. Surfaces that repeat inside a
   * scroll keep their lower-cost radius; chrome uses 4.
   */
  blurReductionFactor?: number;
  /**
   * `"none"` renders the tinted material without the GPU effect — the path the
   * app already takes for reduced transparency and for surfaces that asked for
   * no blur.
   */
  blurMethod?: NativeBlurMethod;
  /**
   * Accepted for source compatibility with expo-blur call sites. A
   * `RenderEffect` operates on a view's own render node, so there is nothing to
   * sample — see `blurTargetTag` for the one case where a target is real.
   */
  blurTarget?: unknown;
  /**
   * The React tag of a view this plate should FROST — used only by the popup
   * backdrop, where the thing that must be blurred is the page in the main
   * window, not the plate inside the dialog.
   *
   * This is what makes a dialog frost the screen behind it natively instead of
   * painting a film over it. `0`/absent leaves the plate to its own effect.
   */
  blurTargetTag?: number;
  style?: StyleProp<ViewStyle>;
  /** Optional material wash painted *over* the blur inside the native view. */
  overlayColor?: ColorValue;
  /** Children are blurred with the surface (the effect applies to the group). */
  children?: React.ReactNode;
};

type NativeProps = {
  blurTargetTag?: number;
  intensity?: number;
  tint?: NativeBlurTint;
  blurReductionFactor?: number;
  blurMethod?: NativeBlurMethod;
  overlayColor?: ColorValue;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
};

/**
 * `requireNativeComponent` returns a host component that accepts these props
 * directly. On web (and in the Jest renderer, where no native view manager
 * exists) it resolves to a plain `View`, so every test that mounts a glass
 * surface keeps rendering one opaque host instead of throwing.
 *
 * THE OTA RULE: ASK THE BINARY FIRST.
 *
 * `expo-updates` delivers JS to APKs that are already installed, and *the
 * installed APK* decides which view managers exist. This view ships in
 * `plugins/android/NativeBlurView.kt`, which was added in the same release the
 * glass work started — so every 1.4.1 binary in the wild predates it. Calling
 * `requireNativeComponent("NativeBlurView")` unconditionally on one of those
 * throws `Invariant Violation: requireNativeComponent: "NativeBlurView" was
 * not found in the UIManager` on the first screen that draws glass, which is
 * every screen. That is an app-wide crash delivered over the air.
 *
 * So the host is resolved only when `UIManager` reports the view manager, and
 * the component degrades to the themed plate it already specifies below API 31
 * (and behind a `blurMethod="none"`). A missing blur is a flat surface; a
 * missing view manager is a white screen.
 */
function resolveNativeHost(): ReturnType<typeof requireNativeComponent<NativeProps>> | null {
  if (Platform.OS === "web") return null;
  const configs = (UIManager as { getViewManagerConfig?: (name: string) => unknown })
    .getViewManagerConfig?.(NATIVE_NAME);
  /* `NativeUIManager.hasViewManagerConfig` is the modern check; some builds only
     expose `getViewManagerConfig`, so both are consulted and either is enough. */
  const registered = typeof (UIManager as { hasViewManagerConfig?: (name: string) => boolean })
    .hasViewManagerConfig === "function"
    ? (UIManager as unknown as { hasViewManagerConfig: (name: string) => boolean }).hasViewManagerConfig(NATIVE_NAME)
    : Boolean(configs);
  if (!registered) return null;
  return requireNativeComponent<NativeProps>(NATIVE_NAME);
}

let NativeBlurHost = resolveNativeHost();

/** Where no native view manager exists, the surface keeps its themed fill. */
const FALLBACK_TINT: Record<string, string> = {
  dark: "rgba(8,8,12,0.62)",
  light: "rgba(255,255,255,0.66)",
  default: "rgba(8,8,12,0.5)",
};

export function NativeBlurView({
  intensity = 20,
  tint = "dark",
  blurReductionFactor = 1,
  blurMethod = "dimezisBlurViewSdk31Plus",
  overlayColor,
  blurTargetTag,
  style,
  children,
  ...rest
}: NativeBlurViewProps) {
  if (!NativeBlurHost || blurMethod === "none") {
    return (
      <View {...rest} style={[style, { backgroundColor: overlayColor ?? FALLBACK_TINT[tint] ?? FALLBACK_TINT.dark }]}>
        {children}
      </View>
    );
  }

  /* THE MATERIAL IS A PLATE, AND CONTENT SITS ON IT — never inside it.
   *
   * On Android the effect is `View.setRenderEffect()`, which blurs everything
   * that view draws *including its children*: text and icons nested in the
   * material view come out smudged, which is the classic "glass" bug. The plate
   * is therefore rendered childless (the native view is the backdrop layer) and
   * React's children go in a sibling above it. Every call site keeps passing
   * `style` + children exactly as before — this component just changes the
   * structure underneath, so none of the ~20 surfaces that use it had to move.
   *
   * The radius maths stays native (including the reduction factor), and the
   * values go over unchanged, so every tuned call site behaves as it did. */
  return (
    <View {...rest} style={style}>
      <NativeBlurHost
        blurTargetTag={blurTargetTag}
        intensity={intensity}
        tint={tint}
        blurReductionFactor={blurReductionFactor}
        blurMethod={blurMethod}
        overlayColor={overlayColor}
        style={nativeBlurStyles.fill}
      />
      {children}
    </View>
  );
}

/** True when this device can run the GPU blur at all (Android 12+). */
export function nativeBlurSupported(platform: string, version: number | string): boolean {
  if (platform === "ios") return true;
  return platform === "android" && Number(version) >= 31;
}

/** A solid, legible stand-in for a glass surface, used below Android 12. */
export function solidMaterial(tint: NativeBlurTint): string {
  return FALLBACK_TINT[tint] ?? FALLBACK_TINT.dark;
}

export const nativeBlurStyles = StyleSheet.create({
  fill: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
});

export default NativeBlurView;
