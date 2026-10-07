/**
 * Central native Liquid Glass tint. Keep it light enough for the system material
 * to read through, but present enough to protect icon/text contrast across
 * bright and dark backdrops. Surface fills and borders come from lib/theme.ts.
 */
export const GLASS_EFFECT_TINTS = {
  dark: "rgba(20,18,35,0.18)",
  light: "rgba(255,255,255,0.20)",
} as const;
