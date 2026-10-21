import { Platform } from "react-native";

import type * as NavigationBarApi from "expo-navigation-bar";

import {
  navigationBarStyleFor,
  type NavigationBarButtonStyle,
  type ResolvedBarTheme,
} from "./systemBarsCore";

/**
 * THE SYSTEM BARS, IN ONE PLACE.
 *
 * Whisper draws edge-to-edge: the app window covers the whole screen and every
 * screen insets its own content through `react-native-safe-area-context`. That
 * is the layout. What the layout does NOT decide is what Android draws *on* the
 * bars — and that is the bug this module fixes.
 *
 * `expo-status-bar` has always flipped the status-bar icons with the theme, but
 * nothing touched the navigation bar. Its icon appearance also needs to follow
 * the app's theme, not the device theme: Whisper is dark-first and a user can
 * choose Light inside the app while Android itself is still in dark mode. The
 * result of the old code was white navigation buttons on a light app surface in
 * three-button mode — effectively invisible.
 *
 * WHY `expo-navigation-bar` AND NOT A CUSTOM KOTLIN MODULE
 *
 * The Android platform call is
 * `WindowInsetsControllerCompat.setAppearanceLightNavigationBars(...)`, and it
 * has to be applied to the activity window *and* to any extra window React
 * Native creates (selects, the modal presented by the call sheet). Expo's
 * module already owns that window bookkeeping, is the SDK-57-matched version,
 * and is compiled by the same prebuild as everything else. A second custom
 * bridge would only re-implement it worse.
 *
 * THE STYLE NAMES ARE BUTTON COLOURS, NOT BAR COLOURS
 *
 * `expo-navigation-bar` 57 takes `"light" | "dark"` (plus `auto`/`inverted`),
 * and the native module translates `"dark"` into
 * `isAppearanceLightNavigationBars = true`, i.e. **dark buttons**. The package's
 * types document the same thing ("the color of the navigation bar buttons"), so
 * this file maps the app theme explicitly in `systemBarsCore.ts` rather than
 * leaning on `"auto"`: `"auto"` reads `Appearance.getColorScheme()`, which is the
 * device theme, and would be wrong for someone who chose Light inside a
 * dark-mode phone.
 *
 * The contrast attribute stays enabled (see `expo-navigation-bar` in app.json).
 * On Android 10+ the system then paints its own translucent scrim behind the
 * three-button bar, using the appearance flag above to choose light or dark, so
 * the buttons keep contrast over Whisper's near-black or near-white canvas
 * without the app painting an opaque strip over its own content.
 */

export type { NavigationBarButtonStyle, ResolvedBarTheme };

type NavigationBarModule = typeof NavigationBarApi;

declare const require: (name: string) => unknown;

let navigationBarModule: NavigationBarModule | null | undefined;

/**
 * WHY THIS IS A LAZY `require` AND NOT A STATIC `import` — OTA.
 *
 * `expo-navigation-bar` is a native module added after the last shipped binary.
 * Its Android entry point calls `requireNativeModule("ExpoNavigationBar")` at
 * module scope, and that call throws when the native half is absent. A static
 * `import` would therefore throw while the bundle is still evaluating — before
 * any `try/catch` in this file could run — and an OTA update delivered to a
 * phone whose APK predates the module would crash on launch.
 *
 * Resolving it inside the call keeps the JS runnable on a binary that has no
 * such module: the import fails, is swallowed once, and the app keeps the
 * platform's default navigation bar instead of dying. The module is still
 * bundled normally; only its *evaluation* is deferred.
 *
 * This is the OTA half of the same rule the call bridge follows: a native
 * module added in an update must never be able to take the app down when the
 * binary is older than the bundle.
 */
function navigationBar(): NavigationBarModule | null {
  if (navigationBarModule !== undefined) return navigationBarModule;
  try {
    navigationBarModule = require("expo-navigation-bar") as NavigationBarModule;
  } catch {
    navigationBarModule = null;
  }
  return navigationBarModule;
}

/**
 * Applies the navigation-bar button appearance. Android only; a no-op
 * everywhere else. Never throws: a device that refuses the system-bar call
 * (or Expo Go, where the module is absent) must not take a screen down — the
 * bar simply keeps the platform default.
 */
export function applyNavigationBarAppearance(theme: ResolvedBarTheme): void {
  if (Platform.OS !== "android") return;
  const bar = navigationBar();
  if (!bar) return;
  try {
    bar.setStyle(navigationBarStyleFor(theme));
  } catch {
    /* System bars are decoration around the app, never a reason to fail it. */
  }
}
