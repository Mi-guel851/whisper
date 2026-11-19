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
 *
 * DARK THEME DRAWS NOTHING (2026-11-19). The 155° white wash had a hard leading
 * edge, and against pure black that edge is a visible diagonal seam across the
 * card — the "lines showing fadedly on the… cards" in the report, and the bright
 * top edge on the people cards. The website's cards are one flat fill plus one
 * hairline, so on dark theme `cardMaterial()` hands back `transparent` stops and
 * a `transparent` rim, and this component returns `null`: no gradient layer, no
 * extra view, nothing to band. The light theme keeps its gloss, where a white
 * sheet on a pale page needs it.
 */
export function CardSheen({ radius }: { radius: number }) {
  const material = cardMaterial();
  /* Fully flat material (dark theme): draw no layer at all rather than a stack
     of transparent ones — a transparent gradient still allocates a native view
     and, on some Android GPUs, still dithers a faint band. */
  if (material.fill[0] === "transparent" && material.fill[1] === "transparent" && material.rim === "transparent") {
    return null;
  }
  return (
    <>
      <LinearGradient
        colors={material.fill}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { borderRadius: radius }]}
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
