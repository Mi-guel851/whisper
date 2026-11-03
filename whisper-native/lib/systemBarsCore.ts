/**
 * Pure system-bar rules — no React Native, no native module, so the mapping can
 * be unit-tested in Node (tests/system-integration.test.mjs).
 */

export type ResolvedBarTheme = "dark" | "light" | "mono";
export type NavigationBarButtonStyle = "light" | "dark";

/**
 * `expo-navigation-bar`'s style names describe the BAR, not the buttons:
 * `"light"` is a light bar (dark icons), `"dark"` is a dark bar (light icons).
 * Whisper's light theme has a light canvas under a transparent bar, so it needs
 * dark icons (`"dark"`); the dark theme needs `"light"`.
 */
export function navigationBarStyleFor(theme: ResolvedBarTheme): NavigationBarButtonStyle {
  return theme === "light" ? "dark" : "light";
}

/** Status-bar icon colour (`expo-status-bar` uses the same inverted naming). */
export function statusBarStyleFor(theme: ResolvedBarTheme): "light" | "dark" {
  return theme === "light" ? "dark" : "light";
}
