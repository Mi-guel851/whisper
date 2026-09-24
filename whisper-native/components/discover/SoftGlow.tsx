import { View, type StyleProp, type ViewStyle } from "react-native";

/**
 * SOFT GLOW — retired. All glowing is off app-wide, so the coloured pool of
 * light renders nothing; the component stays on the tree so its call sites
 * (featured tiles, the CTA aura) keep their layout untouched. `color`, `size`
 * and `peak` are accepted and ignored.
 */
export function SoftGlow({
  color: _color,
  size: _size,
  peak: _peak,
  style: _style,
}: {
  /** Hex, e.g. `#8B5CF6`. Ignored. */
  color: string;
  /** Diameter, in points. Ignored. */
  size: number;
  /** Opacity at the centre, before the falloff. Ignored. */
  peak?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return <View pointerEvents="none" />;
}
