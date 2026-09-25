import React from "react";
import Svg, { Circle, Path } from "react-native-svg";

/** Shared stroke props for the lucide-path ports below. */
type GlyphProps = { size?: number; color?: string; strokeWidth?: number };

function LucidePaths({
  paths,
  size = 24,
  color = "#FDE047",
  strokeWidth = 2,
}: GlyphProps & { paths: string[] }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {paths.map((d) => (
        <Path key={d} d={d} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </Svg>
  );
}

/** lucide `ArrowDownLeft` — the web wallet's transfer-in glyph. The bundled
    Ionicons set has no diagonal arrows, so the path is ported directly. */
export function ArrowDownLeftGlyph(props: GlyphProps) {
  return <LucidePaths paths={["M17 7 7 17", "M16 17H7V8"]} {...props} />;
}

/** lucide `ArrowUpRight` — the web wallet's transfer-out glyph. */
export function ArrowUpRightGlyph(props: GlyphProps) {
  return <LucidePaths paths={["M7 7h10v10", "M7 17 17 7"]} {...props} />;
}

/**
 * The lucide `Coins` glyph the web /premium page draws (components and
 * app/premium/page.tsx import it from lucide-react) — two coins, the left one
 * carrying the centre tick — as the same stroke-only paths inside the same
 * 24-unit viewBox, so the native coin page reads as the same icon. Colour and
 * stroke width follow the call site, like the web component's `className`.
 */
export function CoinsGlyph({
  size = 24,
  color = "#FDE047",
  strokeWidth = 2,
}: {
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle
        cx={8}
        cy={8}
        r={6}
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M18.09 10.37A6 6 0 1 1 10.34 18"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path d="M7 6h1v4" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      <Path
        d="m16.71 13.88.7.71-2.82 2.82"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
