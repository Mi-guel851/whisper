import { usePathname } from "expo-router";
import { allowsCardGlass } from "./glassBudget";
import { COLORS } from "./theme";
import { useForegroundSurface } from "./useForegroundSurface";
import React, { useContext } from "react";
import { Platform, StyleSheet, View } from "react-native";

/* Imported by file path ON PURPOSE: babel.config.js aliases the specifier
   "expo-blur" to this module, so importing the real package by name here
   would recurse into this file. */
import NativeBlurView from "../node_modules/expo-blur/build/BlurView";
import NativeBlurTargetView from "../node_modules/expo-blur/build/BlurTargetView";
import type { BlurViewProps } from "../node_modules/expo-blur/build/BlurView.types";

import { BLUR_METHOD } from "@/lib/blur";
import { BlurTargetContext } from "@/lib/blurTargetContext";

/**
 * SDK 57's Android Dimezis implementation requires an explicit BlurTargetView.
 * The app supplies a static ambient target for ordinary glass surfaces and
 * screen-specific targets to overlays such as the tab dock. If a surface is
 * mounted outside that provider, render its existing translucent treatment
 * instead of handing the native module an invalid target or letting it crash.
 *
 * Keep the old experimental prop as a compatibility input for any third-party
 * or not-yet-migrated call site, but always forward the stable `blurMethod`
 * prop to expo-blur 57.
 */
export function BlurView(props: BlurViewProps & { allowLiveBlur?: boolean }) {
  const foreground = useForegroundSurface();
  const pathname = usePathname();
  const ambientTarget = useContext(BlurTargetContext);
  const {
    allowLiveBlur = false,
    experimentalBlurMethod: legacyMethod,
    blurMethod: requestedMethod,
    blurTarget: explicitTarget,
    ...nativeProps
  } = props;

  const blurTarget = explicitTarget ?? ambientTarget ?? undefined;
  const requested = requestedMethod ?? legacyMethod ?? BLUR_METHOD;
  const missingTarget = Platform.OS === "android" && requested !== "none" && !blurTarget;
  const unsupportedAndroid = Platform.OS === "android" && Number(Platform.Version) < 31;
  const method = !foreground || unsupportedAndroid || missingTarget ? "none" : requested;

  // Repeated Android cards sample a static ambient canvas, so keep their
  // existing material and reserve GPU captures for explicit chrome/backdrops.
  const allowed = allowLiveBlur || (Platform.OS !== "android" && allowsCardGlass(pathname));
  const { intensity, tint, blurReductionFactor, children, style, ...viewProps } = nativeProps;
  const radius = StyleSheet.flatten(style)?.borderRadius;
  // The outer View and its children keep their identity when blur is suspended.
  // Only the decorative native surface is detached, avoiding a screen remount.
  return <View {...viewProps} style={[style, !foreground && { backgroundColor: COLORS.surfaceSolid }]}>
    {allowed && method !== "none" ? <NativeBlurView key="blur-surface" pointerEvents="none" accessible={false}
      intensity={intensity} tint={tint} blurReductionFactor={blurReductionFactor}
      blurTarget={blurTarget} blurMethod={method} style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: "hidden" }]} /> : null}
    {children}
  </View>;
}

/** Expo's native target component, exported here to avoid the Babel alias. */
export const BlurTargetView = NativeBlurTargetView;

export * from "../node_modules/expo-blur/build/BlurView.types";

