import { StyleSheet, Text, type StyleProp, type TextStyle } from "react-native";

import { COLORS, FLAT_TEXT, GRADIENT_TEXT, LIGHT, useStyles } from "@/lib/theme";

/**
 * Static sky-blue → purple ink. Colour each character inside one native Text
 * element rather than putting a bright gradient behind a MaskedView. That
 * mask previously made lettering appear to glow on dark screens. There is no halo, shadow, animated
 * sweep or separate view that could cast a shadow of the text on iOS.
 */
function interpolateInk(start: string, end: string, fraction: number) {
  const from = parseInt(start.slice(1), 16);
  const to = parseInt(end.slice(1), 16);
  const mix = (shift: number) => Math.round(
    ((from >> shift) & 255) * (1 - fraction) + ((to >> shift) & 255) * fraction
  );
  return `rgb(${mix(16)}, ${mix(8)}, ${mix(0)})`;
}

export function GradientText({
  children,
  style,
  colors: _colors,
  numberOfLines,
  onLightSurface = false,
  testID,
  allowFontScaling,
}: {
  children: string;
  style?: StyleProp<TextStyle>;
  /** Older callers pass their own ramp; native interactive ink is theme-wide. */
  colors?: readonly [string, string];
  numberOfLines?: number;
  /** For always-white controls such as Google, even when the app is dark. */
  onLightSurface?: boolean;
  testID?: string;
  /** The feed drawer matches its web-sized labels; other native ink can scale. */
  allowFontScaling?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const [start, end] = onLightSurface ? LIGHT.gradientText : GRADIENT_TEXT;
  const glyphs = Array.from(children);

  return (
    <Text
      accessible
      accessibilityLabel={children}
      testID={testID}
      allowFontScaling={allowFontScaling}
      numberOfLines={numberOfLines}
      style={[styles.text, onLightSurface && styles.onLightSurface, style, FLAT_TEXT]}
    >
      {glyphs.map((glyph, index) => (
        <Text
          key={index}
          style={{ color: interpolateInk(start, end, glyphs.length === 1 ? 0.5 : index / (glyphs.length - 1)) }}
        >
          {glyph}
        </Text>
      ))}
    </Text>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    text: { color: COLORS.text, fontWeight: "800", letterSpacing: -0.5 },
    onLightSurface: { color: LIGHT.colors.text },
  });
