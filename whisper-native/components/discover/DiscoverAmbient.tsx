import { useId } from "react";
import { StyleSheet } from "react-native";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { COLORS, GLASS, PALETTE_ID } from "@/lib/theme";

/**
 * Web Discover's three ambient tints, drawn once as static SVG gradients.
 *
 * LIGHT THEME ONLY (2026-11-19). On the web these glows sit over a translucent
 * dark page and read as depth; over native's pure black they read as colour —
 * a purple wash in the top-left corner and a cyan one top-right, which is
 * precisely the "still shows some how coloured in purple instead of being
 * fully black" report. Dark gets the flat canvas (`Background` already draws
 * #000 → #000), mono was already flat, so only light keeps the glows — where
 * they are the intended soft tint on white.
 */
export function DiscoverAmbient() {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  if (PALETTE_ID === "mono" || GLASS.tint === "dark") return null;
  const opacity = 0.38;
  return <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} pointerEvents="none" accessible={false} opacity={opacity}>
    <Defs>
      {[["purple", "15%", "8%", COLORS.purple, 0.2], ["blue", "90%", "14%", COLORS.info, 0.12], ["pink", "50%", "95%", COLORS.pink, 0.1]].map(([key, cx, cy, color, alpha]) =>
        <RadialGradient key={String(key)} id={`${id}${key}`} cx={String(cx)} cy={String(cy)} rx="80%" ry="55%">
          <Stop offset="0" stopColor={String(color)} stopOpacity={Number(alpha)} /><Stop offset="1" stopColor={String(color)} stopOpacity={0} />
        </RadialGradient>)}
    </Defs>
    {["purple", "blue", "pink"].map(key => <Rect key={key} width="100%" height="100%" fill={`url(#${id}${key})`} />)}
  </Svg>;
}
