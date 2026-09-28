/* The Ionicons *subpath*, not the package root: `@expo/vector-icons` re-exports
   eighteen font families, and importing the root pulls every one of those
   .ttf files into the APK (~3 MB) although this app only ever uses Ionicons.
   Every other icon import in the app already uses this form. */
import NativeIonicons from "@expo/vector-icons/Ionicons";
import MaskedView from "@react-native-masked-view/masked-view";
import { LinearGradient } from "expo-linear-gradient";
import type { ComponentProps, ReactElement } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { GRADIENT_COLORS, GRADIENT_END, GRADIENT_START } from "@/lib/theme";

/**
 * Native Ionicons, flat, everywhere.
 *
 * WHAT THIS USED TO DO (and why it no longer does)
 *
 * Every coloured glyph — anything that was not explicitly white/neutral — was
 * alpha-masked with the shared cyan → violet Start-button ramp. That meant the
 * tab bar, the feed action row, sheet rows, settings rows and every accent
 * affordance in the app rendered as a gradient, with a `MaskedView` and an
 * `androidRenderingMode="software"` offscreen pass behind each one. Two costs:
 * it looked nothing like the website (which paints icons flat and keeps the
 * ramp for button fills), and it made long lists materially slower, because
 * every masked glyph is a separate composited layer.
 *
 * The wrapper survives because ~120 files import `BrandIonicons` from here and
 * because it is still the right seam for the one case that legitimately wants a
 * ramp: an icon *inside a button*. That is now opt-in per call site through the
 * `gradient` prop, and nothing in the app passes it implicitly.
 *
 * Everything else falls straight through to the real Ionicons, so a `color`
 * prop means exactly what it says.
 */
type IoniconProps = ComponentProps<typeof NativeIonicons>;

type BrandIoniconsProps = IoniconProps & {
  /**
   * Opt-in only. Paints this one glyph with the brand ramp.
   *
   * Reserved for glyphs sitting *on* a branded control (a button's leading
   * icon). Never use it for navigation, list, or status iconography — the whole
   * point of the 2026-09-28 change is that those stay flat.
   */
  gradient?: boolean;
};

type BrandIoniconsComponent = ((props: BrandIoniconsProps) => ReactElement) & {
  glyphMap: typeof NativeIonicons.glyphMap;
};

const BrandIonicons = Object.assign(
  function BrandIonicons({ gradient = false, color, size = 24, style, ...iconProps }: BrandIoniconsProps) {
    if (!gradient) {
      return <NativeIonicons {...iconProps} color={color} size={size} style={style} />;
    }

    const glyphSize = typeof size === "number" ? size : 24;
    return (
      <MaskedView
        style={[{ width: glyphSize, height: glyphSize }, style as StyleProp<ViewStyle>]}
        maskElement={
          <View style={styles.mask} accessible={false} importantForAccessibility="no-hide-descendants">
            <NativeIonicons {...iconProps} size={glyphSize} color="#000000" />
          </View>
        }
        androidRenderingMode="software"
      >
        <LinearGradient
          colors={GRADIENT_COLORS}
          start={GRADIENT_START}
          end={GRADIENT_END}
          style={StyleSheet.absoluteFill}
        />
      </MaskedView>
    );
  },
  { glyphMap: NativeIonicons.glyphMap },
) as BrandIoniconsComponent;

export { BrandIonicons };

const styles = StyleSheet.create({
  mask: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
  },
});
