import React from "react";
import { View } from "react-native";

/* Imported by file path ON PURPOSE: babel.config.js aliases the specifier
   "expo-blur" to this module, so importing the real package by name here
   would recurse into this file. The relative path is invisible to the alias
   and reaches the same typed build the app would otherwise get. */
import NativeBlurView from "../node_modules/expo-blur/build/BlurView";
import type { BlurViewProps } from "../node_modules/expo-blur/build/BlurView.types";

import { BLUR_METHOD } from "@/lib/blur";

/**
 * THE BLUR MOUNT GATE — why "the prop is not enough" is enforced in code.
 *
 * expo-blur 14.1.4's Android view (`ExpoBlurView.kt`) calls
 * `setupWith(activityRoot, RenderEffectBlur|RenderScriptBlur)` in the view's
 * constructor, i.e. BEFORE React's props (including `experimentalBlurMethod`)
 * are applied. Sampling the activity root while react-native-screens is
 * animating the screen that mounts the view is the documented path to the
 * two fatal main-thread exceptions behind the "Whisper has stopped" dialog
 * (expo/expo#37904, fixed upstream only in expo-blur 15.0.0 / SDK 54).
 *
 * So the only safe Android policy on this SDK is to never construct the
 * native view at all. `lib/blur.ts` makes `BLUR_METHOD` "none" on Android,
 * and this component — substituted for the real one everywhere by the
 * `expo-blur` alias in babel.config.js — renders a plain `View` whenever the
 * effective method is "none", on either platform (the auth shell's
 * `AuthGlass` policy arrives here the same way on iOS).
 *
 * The fallback View carries the caller's `style`, `pointerEvents` and
 * children, so every glass surface keeps its layout, its fill (painted by the
 * surfaces themselves, under the blur, by design) and its hit-testing; only
 * the backdrop sample is absent until the SDK 54 way back in lib/blur.ts.
 */
export function BlurView(props: BlurViewProps) {
  const method = props.experimentalBlurMethod ?? BLUR_METHOD;
  if (method === "none") {
    return (
      <View style={props.style} pointerEvents={props.pointerEvents}>
        {props.children}
      </View>
    );
  }
  return <NativeBlurView {...props} />;
}

export * from "../node_modules/expo-blur/build/BlurView.types";
