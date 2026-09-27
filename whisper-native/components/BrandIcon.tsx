/* The Ionicons *subpath*, not the package root: `@expo/vector-icons` re-exports
   eighteen font families, and importing the root pulls every one of those
   .ttf files into the APK (~3 MB) although this app only ever uses Ionicons.
   Every other icon import in the app already uses this form. */
import NativeIonicons from "@expo/vector-icons/Ionicons";
import MaskedView from "@react-native-masked-view/masked-view";
import { LinearGradient } from "expo-linear-gradient";
import type { ComponentProps, ReactElement } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, isGradientIconColor } from "@/lib/theme";

/**
 * Native Ionicons with a shared Whisper treatment for brand-accent glyphs.
 *
 * Neutral and white glyphs keep their original ink. Every colored glyph—whether
 * it was previously cyan, violet, green, pink, or another accent—is alpha-masked
 * with the same left-to-right cyan → blue → violet ramp as the pictured Start
 * button. Keeping the wrapper at the vector-icon import boundary applies the
 * treatment consistently throughout every native screen.
 */
type IoniconProps = ComponentProps<typeof NativeIonicons>;
type BrandIoniconsComponent = ((props: IoniconProps) => ReactElement) & {
  glyphMap: typeof NativeIonicons.glyphMap;
};

const BrandIonicons = Object.assign(
  function BrandIonicons(props: IoniconProps) {
    const {
      color,
      size = 24,
      style,
      accessible,
      accessibilityLabel,
      accessibilityHint,
      accessibilityRole,
      accessibilityState,
      testID,
      ...iconProps
    } = props;

    if (!isGradientIconColor(color)) {
      return <NativeIonicons {...props} />;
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
        accessible={accessible}
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        accessibilityRole={accessibilityRole}
        accessibilityState={accessibilityState}
        testID={testID}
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
