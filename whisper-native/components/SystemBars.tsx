import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";

import { applyNavigationBarAppearance } from "@/lib/systemBars";
import { useTheme } from "@/lib/ThemeProvider";

/**
 * The one component that owns both system bars.
 *
 * It replaces the theme-blind `ThemedStatusBar` that used to live in the root
 * layout:
 *
 *   - the status bar follows `resolvedTheme` (as before);
 *   - the navigation bar buttons follow the SAME value, through
 *     `lib/systemBars.ts`. Android remembers window appearance per activity, so
 *     the value is re-applied whenever the theme changes and whenever the app
 *     returns to the foreground (an activity can be recreated while the process
 *     keeps its JS state, e.g. after a configuration or memory event).
 *
 * Mounted exactly once, above the navigator, under `ThemeProvider`.
 */
export function SystemBars() {
  const { resolvedTheme, ready, palette } = useTheme();

  useEffect(() => {
    if (!ready) return;
    applyNavigationBarAppearance(resolvedTheme);
    /* Paint the window behind the app with the active canvas colour.
       This is what the navigation bar is drawn over in edge-to-edge mode:
       `windowBackground` in the Android theme is still the launch colour
       (#0B0917), so switching to the light theme left a dark strip under the
       gesture bar and behind the keyboard's rounded corners. expo-system-ui
       changes the root view's own background, which is the surface Android
       actually composites — no opaque bar strip, no colour mismatch. */
    void SystemUI.setBackgroundColorAsync(palette.colors.background).catch(() => {
      /* Web/older shells may not support this; the theme's own views still
         paint the canvas. */
    });
  }, [palette, ready, resolvedTheme]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") applyNavigationBarAppearance(resolvedTheme);
    });
    return () => subscription.remove();
  }, [resolvedTheme]);

  /* Before hydration the app paints dark (the documented, dark-first default),
     so the icons must be light in that first frame too. Using the default
     instead of `resolvedTheme` would flash dark icons on the dark launch
     surface. */
  const theme = ready ? resolvedTheme : "dark";

  return <StatusBar style={theme === "light" ? "dark" : "light"} />;
}
