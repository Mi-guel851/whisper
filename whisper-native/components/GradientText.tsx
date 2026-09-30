import { StyleSheet, Text, type StyleProp, type TextStyle } from "react-native";

import {
  BRAND_INK_GRADIENT,
  BRAND_LANDING_GRADIENT,
  COLORS,
  FLAT_TEXT,
  LIGHT,
  useStyles,
} from "@/lib/theme";

/**
 * The flat ink every label, link and title in the app is painted with.
 *
 * This component used to colour each glyph along a sky-blue → violet ramp, so
 * *every* label in the app — tab labels, drawer rows, sheet actions, button
 * captions — read as a gradient. The web does none of that: `globals.css`
 * resolves a label to `var(--theme-text)`, a link to `var(--theme-text-secondary)`,
 * a button caption to `#ffffff`. Flat ink on a coloured chip reads as an
 * invented brand element, so the ramp is gone from native text app-wide.
 *
 * Prefer the plain `Text` this returns — `<Text style={…}>` — for anything new;
 * the wrapper survives so existing call sites and their test ids keep working.
 * `testID` and `allowFontScaling` are the two props a caller actually needs.
 */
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
  /** Accepted and ignored: text carries no ramp. */
  colors?: readonly string[];
  numberOfLines?: number;
  /** For always-white controls such as Google, even when the app is dark. */
  onLightSurface?: boolean;
  testID?: string;
  /** The feed drawer matches its web-sized labels; other native ink can scale. */
  allowFontScaling?: boolean;
}) {
  const styles = useStyles(makeStyles);

  return (
    <Text
      accessible
      accessibilityLabel={children}
      testID={testID}
      allowFontScaling={allowFontScaling}
      numberOfLines={numberOfLines}
      style={[styles.text, onLightSurface && styles.onLightSurface, style, FLAT_TEXT]}
    >
      {children}
    </Text>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    text: { color: COLORS.text, fontWeight: "800", letterSpacing: -0.5 },
    onLightSurface: { color: LIGHT.colors.text },
  });

/**
 * The one gradient ink that is allowed, because the web has exactly one: the
 * marketing word painted with the global ramp
 * (`linear-gradient(115deg, from 0%, purple 52%, pink 100%)` on the app,
 * `--brand-gradient` on the landing after it dropped its campaign palette) —
 * the same paint behind `.theme-accent-text` / `.premium-gradient-text`.
 *
 * It is a *headline* treatment on the site, so it stays a headline treatment
 * here: one word of the landing hero and nothing else. Glyph-by-glyph colour
 * mixing (rather than a masked gradient) keeps it static, shadow-free and
 * legible to a screen reader as one string.
 */
export function AccentText({
  children,
  style,
  landing = false,
  numberOfLines,
  testID,
  allowFontScaling,
}: {
  children: string;
  style?: StyleProp<TextStyle>;
  /**
   * Kept for the two landing call sites. It now selects the same global ramp
   * as everywhere else — the landing and the app no longer run separate
   * palettes — so `landing` is a name, not a second colour set.
   */
  landing?: boolean;
  numberOfLines?: number;
  testID?: string;
  allowFontScaling?: boolean;
}) {
  const stops = landing ? BRAND_LANDING_STOPS : BRAND_INK_GRADIENT;
  const glyphs = Array.from(children);

  return (
    <Text
      accessible
      accessibilityLabel={children}
      testID={testID}
      allowFontScaling={allowFontScaling}
      numberOfLines={numberOfLines}
      style={[style, FLAT_TEXT]}
    >
      {glyphs.map((glyph, index) => (
        <Text key={index} style={{ color: inkAt(stops, glyphs.length === 1 ? 0.5 : index / (glyphs.length - 1)) }}>
          {glyph}
        </Text>
      ))}
    </Text>
  );
}

const BRAND_LANDING_STOPS = BRAND_LANDING_GRADIENT;

/** Sample a CSS multi-stop ramp at `t` (0…1) along the whole word. */
function inkAt(stops: readonly string[], t: number): string {
  const position = t * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.floor(position));
  return mixHex(stops[index], stops[index + 1], position - index);
}

function mixHex(from: string, to: string, fraction: number): string {
  const a = parseInt(from.slice(1), 16);
  const b = parseInt(to.slice(1), 16);
  const mix = (shift: number) =>
    Math.round(((a >> shift) & 255) * (1 - fraction) + ((b >> shift) & 255) * fraction);
  return `rgb(${mix(16)}, ${mix(8)}, ${mix(0)})`;
}
