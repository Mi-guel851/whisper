import { usePathname } from "expo-router";
import { allowsCardGlass } from "./glassBudget";
import { COLORS } from "./theme";
import React, { useContext } from "react";
import { Platform, View } from "react-native";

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
  const method = Platform.OS === "android" && requested !== "none" && !blurTarget ? "none" : requested;

  if ((!allowLiveBlur && !allowsCardGlass(pathname)) || method === "none") {
    const {
      intensity: _intensity,
      tint: _tint,
      blurReductionFactor: _blurReductionFactor,
      ...viewProps
    } = nativeProps;
    // These are valid BlurView-only inputs but intentionally unused by a plain
    // View fallback. Keep the rest of ViewProps (accessibility, layout, events)
    // intact so opting out of blur never changes the surface's behavior.
    void _intensity;
    void _tint;
    void _blurReductionFactor;
    return <View {...viewProps} style={[viewProps.style, !allowLiveBlur && !allowsCardGlass(pathname) && { backgroundColor: COLORS.surfaceSolid }]} />;
  }

  return <NativeBlurView {...nativeProps} blurTarget={blurTarget} blurMethod={method} />;
}

/** Expo's native target component, exported here to avoid the Babel alias. */
export const BlurTargetView = NativeBlurTargetView;

export * from "../node_modules/expo-blur/build/BlurView.types";

