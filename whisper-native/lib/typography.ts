import type { TextStyle } from "react-native";

/**
 * WHISPER TYPE SCALE — one vocabulary for text (Phase A finesse).
 *
 * Material 3's role names (display / headline / title / body / label ×
 * large / medium / small) at Whisper's own sizes: the values below are the
 * sizes the feed, chat, profile and headers already shipped with, named so
 * a new surface picks a role instead of inventing a size. Applying a token
 * must never silently reflow a screen — where a surface needs emoji-safe
 * leading or a tighter line box, it overrides `lineHeight` after spreading
 * the token, and that override is the documented exception.
 *
 * Colour is deliberately absent: ink comes from the live palette
 * (`COLORS.*`), so both dark themes (coloured + mono) keep their AA pairs
 * and a theme switch repaints type with everything else.
 */

export const TYPE = {
  displayLarge: { fontSize: 32, lineHeight: 38, fontWeight: "800", letterSpacing: -0.6 },
  displayMedium: { fontSize: 28, lineHeight: 34, fontWeight: "800", letterSpacing: -0.5 },
  displaySmall: { fontSize: 24, lineHeight: 30, fontWeight: "800", letterSpacing: -0.4 },
  headlineLarge: { fontSize: 22, lineHeight: 28, fontWeight: "700", letterSpacing: -0.3 },
  headlineMedium: { fontSize: 20, lineHeight: 26, fontWeight: "800", letterSpacing: -0.2 },
  headlineSmall: { fontSize: 18, lineHeight: 24, fontWeight: "800" },
  titleLarge: { fontSize: 17, lineHeight: 23, fontWeight: "700" },
  titleMedium: { fontSize: 16, lineHeight: 22, fontWeight: "700" },
  titleSmall: { fontSize: 15, lineHeight: 20, fontWeight: "700" },
  bodyLarge: { fontSize: 15.5, lineHeight: 22, fontWeight: "400" },
  bodyMedium: { fontSize: 14, lineHeight: 20, fontWeight: "400" },
  bodySmall: { fontSize: 13, lineHeight: 18, fontWeight: "400" },
  labelLarge: { fontSize: 14, lineHeight: 19, fontWeight: "700" },
  labelMedium: { fontSize: 12.5, lineHeight: 17, fontWeight: "700" },
  labelSmall: { fontSize: 11.5, lineHeight: 16, fontWeight: "600" },
} as const satisfies Record<string, TextStyle>;

export type TypeRole = keyof typeof TYPE;
