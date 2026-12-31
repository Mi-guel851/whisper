/**
 * Babel config for the Whisper native app (expo-router version).
 *
 * NativeWind is deliberately NOT wired in any more (2026-09-25). No component
 * in the app uses `className` — every style is a StyleSheet — yet the
 * NativeWind JSX runtime still wrapped every View/Text/Pressable in its CSS
 * interop layer. That wrapper dropped Pressable's function-form style
 * (`style={({ pressed }) => [...]}`), so every row, pill and tile written that
 * way rendered unstyled: the Account options rows stacked icon-over-label, the
 * Logout pill lost its frame, emoji tiles collapsed to one side. Plain React
 * JSX renders those exactly as written.
 *
 * `react-native-worklets/plugin` must stay last for Reanimated 4.
 */
module.exports = function (api) {
  api.cache(true);

  /* Production bundles ship no narration: `console.log/debug/info` are stripped
   * at build time rather than left for the engine to filter at runtime. `error`
   * and `warn` are kept on purpose — `lib/globalErrorHandler.ts` forwards them
   * into the crash recorder, so they are diagnostics, not chatter.
   *
   * `api.cache(true)` above is what makes this safe: Metro re-evaluates this
   * config per build, and the branch is a constant for the whole build. */
  const isProduction =
    process.env.BABEL_ENV === "production" || process.env.NODE_ENV === "production";

  return {
    presets: ["babel-preset-expo"],
    plugins: [
      [
        "module-resolver",
        {
          root: ["./"],
          alias: {
            "@": "./",
            /* Glass surfaces no longer import a managed blur package: every
               one of them reads `@/lib/safeBlur`, which fronts the app's own
               native view. The old `expo-blur` alias existed to redirect a
               third-party import that no longer exists. */
            /* Expo Go preview boundaries: prevent eager top-level native throws
               for Android push removal (`expo-notifications`), absent
               `ExpoMediaLibraryNext` in Expo Go (`expo-media-library`),
               modern JSI `FileSystem` (`expo-file-system`), and native call
               audio routing (`react-native-incall-manager`), while delegating
               straight to the real native modules in development/release builds. */
            "expo-notifications": "./lib/safeNotifications",
            "expo-media-library": "./lib/safeMediaLibrary",
            "^expo-file-system$": "./lib/safeFileSystem",
            "^expo-file-system/legacy$": "./lib/safeFileSystemLegacy",
            "react-native-incall-manager": "./lib/calls/safeInCallManager",
          },
        },
      ],
      ...(isProduction
        ? [["transform-remove-console", { exclude: ["error", "warn"] }]]
        : []),
      "react-native-worklets/plugin", // ← must stay last
    ],
  };
};