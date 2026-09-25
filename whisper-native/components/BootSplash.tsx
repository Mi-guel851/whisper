import React from "react";
import { Image, StyleSheet, View, useWindowDimensions } from "react-native";

/**
 * The boot splash — the Capacitor app's launch screen, ported one-to-one.
 *
 * The Capacitor bundle shows a solid `#634BFF` purple field
 * (`splashBackground` in android/app/src/main/res/values/colors.xml) with the
 * white WHISPER wordmark centred on it (`drawable/splash_icon.png`). The
 * native `assets/splash.png` is those exact bytes and `app.json` paints the
 * same purple behind it, so the OS splash and this view are the same picture:
 * when the native splash hands over to JS mid-launch, nothing visibly changes.
 *
 * Rendered anywhere the app is still loading behind the launch — the root
 * layout's session/theme gate, the index fork, the auth stack's own loader —
 * so a cold start reads as one unbroken purple splash until the first screen.
 */

/** `splashBackground` — the Capacitor launch purple. */
export const SPLASH_PURPLE = "#634BFF";

export function BootSplash() {
  const { width } = useWindowDimensions();
  /* The launcher-scale wordmark: three quarters of the screen, capped the way
     the system splash caps its icon, so the handoff keeps its size. */
  const size = Math.min(Math.round(width * 0.74), 288);

  return (
    <View style={styles.root}>
      <Image
        source={require("../assets/splash.png")}
        style={{ width: size, height: size }}
        resizeMode="contain"
        accessible
        accessibilityLabel="Whisper"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: SPLASH_PURPLE,
    alignItems: "center",
    justifyContent: "center",
  },
});

export default BootSplash;
