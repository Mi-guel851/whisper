import { LinearGradient } from "expo-linear-gradient";
import { StyleSheet, View } from "react-native";

import { cardMaterial } from "@/lib/theme";

/**
 * THE SHEEN AND THE RIM — the two things that make a card look like a lit sheet
 * instead of a grey rectangle, as one absolutely positioned layer.
 *
 * Drop it in as the FIRST child of a card that already carries
 * `cardMaterial().plate` / `.border` (see the long note on `cardMaterial` in
 * `lib/theme.ts`). Later siblings paint over it, so no z-index or reordering of
 * the caller's children is needed.
 *
 * The radius is required rather than inherited: React Native does not inherit
 * `borderRadius`, and a square gradient inside a rounded card would paint four
 * corners outside the border.
 */
export function CardSheen({ radius }: { radius: number }) {
  const material = cardMaterial();
  return (
    <>
      <LinearGradient
        colors={material.fill}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        pointerEvents="none"
        style={[StyleSheet.absoluteFillObject, { borderRadius: radius }]}
      />
      {/* `inset 0 1px 0` in CSS, as one 1pt line inset by the border width. */}
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: 1,
          left: 1,
          right: 1,
          height: 1,
          borderRadius: 1,
          backgroundColor: material.rim,
        }}
      />
    </>
  );
}
