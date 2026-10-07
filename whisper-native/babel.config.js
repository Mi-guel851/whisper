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
 * `react-native-reanimated/plugin` must stay last.
 */
module.exports = function (api) {
  api.cache(true);

  return {
    presets: ["babel-preset-expo"],
    plugins: [
      [
        "module-resolver",
        {
          root: ["./"],
          alias: {
            "@": "./",
            /* THE CRASH GATE (2026-10-07): every `import { BlurView } from
               "expo-blur"` in the app resolves to lib/safeBlur.tsx, which
               never constructs expo-blur 14.1.4's Android native view when
               the effective method is "none" (all of Android, on this SDK —
               see lib/blur.ts). Removing this line is the SDK-54 way back. */
            "expo-blur": "./lib/safeBlur",
          },
        },
      ],
      "react-native-reanimated/plugin", // ← must stay last
    ],
  };
};