import { useId } from "react";
import { StyleSheet } from "react-native";
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import { BRAND_GRADIENT, GLASS, PALETTE_ID } from "@/lib/theme";

/** Static counterpart of the web profile-cover background; no animated blur. */
export function ProfileCoverArtwork() {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const light = GLASS.tint === "light";
  const mono = PALETTE_ID === "mono";
  const colors = mono ? ["#16181c", "#0a0a0a", "#000000"]
    : light ? ["#f0fcfe", "#e4e9fe", "#ebe3fe"] : ["#0e1833", "#2b1b51", "#0c1f2f"];
  return <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} pointerEvents="none" accessible={false}>
    <Defs>
      <LinearGradient id={`${id}base`} x1="0" y1="0" x2="100%" y2="60%">
        <Stop offset="0" stopColor={colors[0]} /><Stop offset="0.54" stopColor={colors[1]} /><Stop offset="1" stopColor={colors[2]} />
      </LinearGradient>
      {[["purple", "50%", "112%", BRAND_GRADIENT[2]], ["cyan", "88%", "4%", BRAND_GRADIENT[0]], ["blue", "10%", "6%", BRAND_GRADIENT[1]]].map(([key, cx, cy, color]) =>
        <RadialGradient key={key} id={`${id}${key}`} cx={cx} cy={cy} rx="55%" ry="100%">
          <Stop offset="0" stopColor={color} stopOpacity={light ? 0.2 : 0.3} /><Stop offset="1" stopColor={color} stopOpacity={0} />
        </RadialGradient>)}
    </Defs>
    <Rect width="100%" height="100%" fill={`url(#${id}base)`} />
    {!mono ? ["purple", "cyan", "blue"].map(key => <Rect key={key} width="100%" height="100%" fill={`url(#${id}${key})`} />) : null}
  </Svg>;
}
