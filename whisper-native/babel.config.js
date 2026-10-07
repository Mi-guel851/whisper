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

  return {
    presets: ["babel-preset-expo"],
    plugins: [
      [
        "module-resolver",
        {
          root: ["./"],
          alias: {
            "@": "./",
            /* Explicit `"none"` policies resolve to a plain View, and SDK 57
               surfaces receive their BlurTargetView ref through safeBlur.tsx.
               Keep this alias so policy stays uniform without changing each
               import site. */
            "expo-blur": "./lib/safeBlur",
          },
        },
      ],
      "react-native-worklets/plugin", // ← must stay last
    ],
  };
};