import { StyleSheet, View, useWindowDimensions } from "react-native";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";

import { COLORS, GLASS, useStyles } from "@/lib/theme";

/**
 * THE DISCOVER PAGE'S AMBIENT LIGHT — the fixed layer its glass floats on.
 *
 * The web page parks three huge blurred circles behind itself
 * (`app/discover/page.tsx`, `.discover-ambient`):
 *
 *   -520px / -110px blur, top-left,   violet at 20%
 *   420px / -100px blur, top-right,   cyan (--theme-info) at 12%
 *   600×700 / -120px blur, bottom,    pink at 10%
 *
 * `.discover-ambient` sits at `opacity: .9` in dark mode and `.38` in light, so
 * the light is atmosphere in both themes rather than a dark-mode-only blob.
 *
 * Native cannot blur these either, so each one is the same soft radial falloff
 * `SoftGlow` uses — a `RadialGradient` circle whose alpha reaches zero before
 * the geometry ends, which is the closest a non-blurrable platform gets to a
 * 110px gaussian. The colours are read from the palette (`COLORS.purple`,
 * `COLORS.info`, `COLORS.pink`) so the light theme gets its own soft wash
 * instead of violet carrying over, exactly as the token-derived web version
 * does.
 *
 * Rendered as `Screen`'s `ambient` slot: above the base canvas, below the safe
 * area, and never inside the scroll view — the page scrolls over it and the
 * light stays put. Decoration only: no touches, hidden from the a11y tree.
 */
export function DiscoverAmbient() {
  const styles = useStyles(makeStyles);
  const { width, height } = useWindowDimensions();

  return (
    <View
      pointerEvents="none"
      style={styles.root}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width={width} height={height}>
        <Defs>
          <RadialGradient id="discover-ambient-violet" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={COLORS.purple} stopOpacity={0.3} />
            <Stop offset="0.5" stopColor={COLORS.purple} stopOpacity={0.11} />
            <Stop offset="1" stopColor={COLORS.purple} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="discover-ambient-cyan" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={COLORS.info} stopOpacity={0.2} />
            <Stop offset="0.55" stopColor={COLORS.info} stopOpacity={0.07} />
            <Stop offset="1" stopColor={COLORS.info} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="discover-ambient-pink" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={COLORS.pink} stopOpacity={0.17} />
            <Stop offset="0.55" stopColor={COLORS.pink} stopOpacity={0.055} />
            <Stop offset="1" stopColor={COLORS.pink} stopOpacity={0} />
          </RadialGradient>
        </Defs>

        {/* top-left violet — the page's leading light */}
        <Circle cx={-40} cy={-30} r={290} fill="url(#discover-ambient-violet)" />
        {/* top-right cyan — reads behind the rail's right edge */}
        <Circle cx={width + 40} cy={height * 0.06} r={230} fill="url(#discover-ambient-cyan)" />
        {/* bottom-centre pink — anchors the Support and Legal blocks */}
        <Circle cx={width * 0.5} cy={height + 30} r={380} fill="url(#discover-ambient-pink)" />
      </Svg>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: {
      ...StyleSheet.absoluteFillObject,
      /* `.discover-ambient` — dense in dark, a soft wash in light. */
      /* The reference discover page is an almost-black canvas. Keep only a
        trace of the fixed web glows so they never wash out card text. */
      opacity: GLASS.tint === "dark" ? 0.22 : 0.12,
    },
  });
