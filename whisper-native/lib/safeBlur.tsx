/**
 * THE GLASS BOUNDARY.
 *
 * Every glass surface in the app imports from here — `components/glass/*`,
 * `components/PopupBackdropHost`, `components/chat/MessageActionMenu`, the tab
 * layouts — and this module is now a thin policy layer over the app's *own*
 * native blur view (`components/native/NativeBlurView`, backed by
 * `plugins/android/NativeBlurView.kt` and `plugins/ios/NativeBlurView.m`).
 *
 * WHY THE MANAGED BLUR PACKAGE IS GONE
 *
 * The package this module used to front drew its Android frost by capturing the
 * window into a bitmap, scaling it, blurring the bitmap and painting it. That
 * needed an explicit `BlurTargetView` per sampled surface so it knew what to
 * copy — which is why this module was a target registry — and it cost a capture
 * per surface per frame. Android 12+ has the blur built in:
 * `RenderEffect.createBlurEffect()` on the view itself, run by the render
 * thread, no snapshot and no JS. The native view in this repo uses that, and
 * falls back to a solid translucent plate below API 31 instead of paying for a
 * software blur.
 *
 * WHAT STILL LIVES HERE
 *
 * The policy, unchanged, because it is the part that made the app feel fast:
 *
 *   - below Android 12 (and whenever the app is in the background) glass is
 *     suspended and the surface keeps its themed fill;
 *   - a surface that did not opt into live blur (`allowLiveBlur`) renders a
 *     flat themed plate, so repeated list tiles never sample anything;
 *   - surfaces can ask for `blurMethod="none"` (reduce transparency, auth
 *     fields) and get the same plate.
 *
 * The suspension is a *render* decision, not a remount: the outer View and the
 * children keep their identity; only the decorative native layer detaches.
 */
import * as Router from "expo-router";
import { allowsCardGlass } from "./glassBudget";
import { COLORS } from "./theme";
import { useForegroundSurface } from "./useForegroundSurface";
import React from "react";
import { Platform, StyleSheet, View, type ColorValue, type StyleProp, type ViewStyle } from "react-native";

import { NativeBlurView as NativeBlur } from "@/components/native/NativeBlurView";
import { BLUR_METHOD } from "@/lib/blur";

/** The blur tint vocabulary, kept so call sites and theme tokens type-check. */
export type BlurTint =
  | "light"
  | "dark"
  | "default"
  | "extraLight"
  | "regular"
  | "prominent"
  | "systemUltraThinMaterial"
  | "systemThinMaterial"
  | "systemMaterial"
  | "systemThickMaterial"
  | "systemChromeMaterial"
  | "systemUltraThinMaterialLight"
  | "systemThinMaterialLight"
  | "systemMaterialLight"
  | "systemThickMaterialLight"
  | "systemChromeMaterialLight"
  | "systemUltraThinMaterialDark"
  | "systemThinMaterialDark"
  | "systemMaterialDark"
  | "systemThickMaterialDark"
  | "systemChromeMaterialDark";

export type BlurMethod = "none" | "dimezisBlurView" | "dimezisBlurViewSdk31Plus";

/**
 * The old target handle. A `RenderEffect` samples whatever is behind the view
 * in the same window, so nothing has to be handed to it — but the type stays
 * exported and accepted so every existing call site (and every test that mounts
 * one) keeps working.
 */
export type BlurTargetRef = React.RefObject<View | null>;

export type BlurViewProps = {
  intensity?: number;
  tint?: BlurTint;
  blurMethod?: BlurMethod;
  blurTarget?: BlurTargetRef | View | null;
  blurReductionFactor?: number;
  /** Legacy prop name, still accepted. */
  experimentalBlurMethod?: string;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
  /** Optional material wash over the blur. */
  overlayColor?: ColorValue;
  [key: string]: unknown;
};

/** Android below 12 has no `RenderEffect`; iOS always has a material. */
export function supportsNativeBlur(platform: string, version: number | string): boolean {
  return platform === "ios" || Number(version) >= 31;
}

/**
 * `usePathname`, defensively.
 *
 * Glass is mounted from surfaces that also render in a test renderer that only
 * stubs part of expo-router, and a missing hook must not take a screen down —
 * the glass policy simply falls back to "this is a page, not a card list",
 * which is the same answer the budget gives for a route it does not know.
 */
function useGlassPathname(): string | null {
  const hook = (Router as { usePathname?: () => string }).usePathname;
  if (typeof hook !== "function") return null;
  return hook();
}

export function BlurView(props: BlurViewProps & { allowLiveBlur?: boolean }) {
  const foreground = useForegroundSurface();
  const pathname = useGlassPathname();
  const {
    allowLiveBlur = false,
    experimentalBlurMethod: legacyMethod,
    blurMethod: requestedMethod,
    /* Accepted, deliberately unused: see the note on BlurTargetRef. */
    blurTarget: _target,
    intensity,
    tint = "dark",
    blurReductionFactor,
    overlayColor,
    children,
    style,
    ...viewProps
  } = props;

  const requested = requestedMethod ?? legacyMethod ?? BLUR_METHOD;
  /* One policy decides whether an Android surface may blur at all: below API
     31 there is no RenderEffect, so the material plate is the honest answer. */
  const unsupportedAndroid = Platform.OS === "android" && Number(Platform.Version) < 31;
  const method = !foreground || unsupportedAndroid ? "none" : requested;

  /* Repeated Android cards go without a live blur; explicit chrome and every
     iOS surface that the glass budget allows keep theirs. */
  const allowed = allowLiveBlur || (Platform.OS !== "android" && allowsCardGlass(pathname ?? ""));
  const radius = StyleSheet.flatten(style)?.borderRadius;
  /* Passed straight through: only the popup backdrop sets it, and it is the one
     case where a plate has a real target (the page behind a dialog). */
  const { blurTargetTag } = props as { blurTargetTag?: number };
  const suspended = !foreground;

  // The outer View and its children keep their identity when blur is suspended.
  // Only the decorative native surface is detached, avoiding a screen remount.
  return (
    <View {...viewProps} style={[style, suspended && { backgroundColor: COLORS.surfaceSolid }]}>
      {allowed && method !== "none" ? (
        <NativeBlur
          key="blur-surface"
          blurTargetTag={blurTargetTag}
          pointerEvents="none"
          accessible={false}
          intensity={intensity ?? 20}
          tint={tint}
          blurMethod={method}
          blurReductionFactor={blurReductionFactor ?? 1}
          overlayColor={overlayColor}
          style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: "hidden" }]}
        />
      ) : null}
      {children}
    </View>
  );
}

/**
 * A layout handle, not a snapshot region.
 *
 * The old blur backend needed a `BlurTargetView` marking the region its Android
 * implementation should sample, and the app wrapped screens and the ambient
 * canvas in one. A `RenderEffect` blurs what is actually behind the view, so
 * there is nothing to mark. The wrapper stays as a plain `View` so the
 * twenty-odd call sites (and the layout plumbing that hands a ref around) keep
 * working — and so a screen still gets an extra layout handle if it wants one,
 * at no cost.
 */
export const BlurTargetView = React.forwardRef<View, React.ComponentProps<typeof View>>(
  function BlurTargetView({ children, ...props }, ref) {
    return (
      <View ref={ref} {...props}>
        {children}
      </View>
    );
  }
);

export default BlurView;
