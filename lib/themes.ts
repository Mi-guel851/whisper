/**
 * Whisper has exactly two themes, both dark (2026-12-31):
 *  - "dark": the dark coloured theme (default for new users)
 *  - "mono": the black-and-white dark theme
 * Light and system-following were removed globally. Stored legacy values
 * ("light"/"system") migrate to "dark" via normalizeThemePreference.
 */
export type ThemeId = "dark" | "mono";
export type ResolvedThemeId = ThemeId;

export type Theme = {
  id: ThemeId;
  name: string;
  swatch: [string, string, string];
};

export const themes: Record<ThemeId, Theme> = {
  dark: {
    id: "dark",
    name: "Dark",
    swatch: ["#000000", "#111111", "#8B5CF6"],
  },
  mono: {
    id: "mono",
    name: "Black & White",
    swatch: ["#000000", "#16181C", "#FFFFFF"],
  },
};

export const themeList = Object.values(themes);

/**
 * Map any stored/account value to a live theme. Legacy "light"/"system"
 * become "dark" (the coloured dark theme); unknown values are no preference.
 */
export function normalizeThemePreference(value: unknown): ThemeId | null {
  if (value === "dark" || value === "mono") return value;
  if (value === "light" || value === "system") return "dark";
  return null;
}
