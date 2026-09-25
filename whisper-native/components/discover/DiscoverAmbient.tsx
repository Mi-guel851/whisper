/**
 * THE DISCOVER PAGE'S AMBIENT LIGHT — retired, along with all glowing
 * app-wide. The component stays exported so `discover.tsx` keeps its
 * `ambient` slot untouched; it simply paints nothing now.
 */
import { View } from "react-native";

export function DiscoverAmbient() {
  return (
    <View
      pointerEvents="none"
      style={{}}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}
