import { View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";

/**
 * SOFT GLOW — a coloured pool of light with no edge to see.
 *
 * The web paints these as a solid circle at a low opacity and then smears it
 * with `filter: blur(40px)`: the accent pooling in the corner of every featured
 * tile, the aura under a gradient CTA, the page's own ambient walks
 * (`blur-[110px]` behind `/discover`). React Native cannot blur a view's own
 * content — `BlurView` samples what is *behind* a surface, never what is inside
 * it — and a plain low-opacity circle keeps a hard rim, which is the tell that
 * the light is a shape and not light.
 *
 * An SVG radial gradient is the portable answer: the alpha falls off from the
 * centre stop to zero, so the pool has no boundary on either platform, with no
 * blur pass and no per-frame GPU sampling. The web's `opacity: 0.34` over a
 * `blur-3xl` circle becomes `peak={0.34}` here.
 *
 * `color` has to be a hex string — SVG stop opacity is a number, so the alpha
 * lives in `stopOpacity` stops rather than in an `rgba()` colour.
 *
 * It is decoration: `pointerEvents="none"`, so it can never take a touch.
 */
export function SoftGlow({
  color,
  size,
  peak = 0.34,
  style,
}: {
  /** Hex, e.g. `#8B5CF6`. */
  color: string;
  /** Diameter, in points. */
  size: number;
  /** Opacity at the centre, before the falloff. */
  peak?: number;
  style?: StyleProp<ViewStyle>;
}) {
  /* One gradient id per colour+size pair: several glows coexist on a screen and
     each SVG resolves `url(#…)` against its own defs. */
  const id = `soft-glow-${color.replace(/[^a-zA-Z0-9]/g, "")}-${Math.round(size)}`;

  return (
    <View pointerEvents="none" style={[{ width: size, height: size }, style]}>
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={color} stopOpacity={peak} />
            <Stop offset="0.45" stopColor={color} stopOpacity={peak * 0.42} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}
