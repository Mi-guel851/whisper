/**
 * Pure system-bar rules — no React Native, no native module, so the mapping can
 * be unit-tested in Node (tests/system-integration.test.mjs).
 */

export type ResolvedBarTheme = "dark" | "mono";
export type NavigationBarButtonStyle = "light" | "dark";

/**
 * `expo-navigation-bar`'s style names describe the BAR, not the buttons:
 * `"light"` is a light bar (dark icons), `"dark"` is a dark bar (light icons).
 * Both Whisper themes are dark, so both need light icons (`"light"`).
 */
export function navigationBarStyleFor(_theme: ResolvedBarTheme): NavigationBarButtonStyle {
  return "light";
}

/** Status-bar icon colour (`expo-status-bar` uses the same inverted naming). */
export function statusBarStyleFor(_theme: ResolvedBarTheme): "light" | "dark" {
  return "light";
}
