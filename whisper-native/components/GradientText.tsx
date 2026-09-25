import { StyleSheet, Text, type StyleProp, type TextStyle } from "react-native";

import { COLORS, useStyles } from "@/lib/theme";

/**
 * Gradient text — retired. All glowing/gradient text is off app-wide.
 *
 * The old render ran every glyph through a `MaskedView` + gradient fill; on a
 * dark background that mask bloom was visible as a halo around the letters —
 * the "text is glowing" defect. Text is now rendered flat, in the theme's
 * text colour, so every consumer (wordmarks, links, titles, coin numbers)
 * becomes flat text without a single screen edit. The `colors` prop is
 * accepted and ignored so the call sites keep their shape.
 */
export function GradientText({
  children,
  style,
  colors: _colors,
  numberOfLines,
}: {
  children: string;
  style?: StyleProp<TextStyle>;
  colors?: readonly [string, string];
  numberOfLines?: number;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Text style={[styles.text, style]} numberOfLines={numberOfLines}>
      {children}
    </Text>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    text: { color: COLORS.text, fontWeight: "800", letterSpacing: -0.5 },
  });
