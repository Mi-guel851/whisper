import Svg, { Circle, Defs, Line, LinearGradient as SvgLinearGradient, Path, Rect, Stop } from "react-native-svg";

import { BRAND_GRADIENT, isGradientIconColor } from "@/lib/theme";

/**
 * The Lucide glyphs the web Discover page, feed drawer and drawer button
 * import from `lucide-react@1.23`.
 *
 * `Users2`, `HelpCircle`, `Loader2` and `BarChart3` are aliases in that
 * package (`users-round`, `circle-question-mark`, `loader-circle`,
 * `chart-column`). The paths below are those alias targets, so a native tile
 * draws the same mark the website does. Stroke defaults match Lucide: 24-box,
 * round caps, width 2.
 */

type LegacyLucideName =
  | "users-2"
  | "gamepad-2"
  | "newspaper"
  | "message-square-diff"
  | "headphones"
  | "help-circle"
  | "scroll-text"
  | "lock"
  | "file-text"
  | "chevron-right"
  | "arrow-right"
  | "user-plus"
  | "check"
  | "loader-2";

/**
 * Lucide's own icon data (`__iconNode` in each `lucide-react@1.23` module),
 * copied verbatim: element name plus attributes. Kept as data rather than JSX
 * so a glyph can be drawn more than once in one Svg — the drawer's sparks
 * stack widened copies under the glyph for their glow.
 */
export type LucideNode =
  | readonly ["path", { d: string }]
  | readonly ["circle", { cx: number; cy: number; r: number }]
  | readonly ["line", { x1: number; x2: number; y1: number; y2: number }]
  | readonly ["rect", { width: number; height: number; x: number; y: number; rx: number; ry: number }];

export const LUCIDE_NODES = {
  user: [
    ["path", { d: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" }],
    ["circle", { cx: 12, cy: 7, r: 4 }],
  ],
  users: [
    ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" }],
    ["path", { d: "M16 3.128a4 4 0 0 1 0 7.744" }],
    ["path", { d: "M22 21v-2a4 4 0 0 0-3-3.87" }],
    ["circle", { cx: 9, cy: 7, r: 4 }],
  ],
  compass: [
    ["circle", { cx: 12, cy: 12, r: 10 }],
    ["path", { d: "m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z" }],
  ],
  bookmark: [
    ["path", { d: "M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z" }],
  ],
  "bar-chart-3": [ // lucide-react `BarChart3` → `chart-column`
    ["path", { d: "M3 3v16a2 2 0 0 0 2 2h16" }],
    ["path", { d: "M18 17V9" }],
    ["path", { d: "M13 17V5" }],
    ["path", { d: "M8 17v-3" }],
  ],
  crown: [
    ["path", { d: "M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z" }],
    ["path", { d: "M5 21h14" }],
  ],
  settings: [
    ["path", { d: "M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" }],
    ["circle", { cx: 12, cy: 12, r: 3 }],
  ],
  megaphone: [
    ["path", { d: "M11 6a13 13 0 0 0 8.4-2.8A1 1 0 0 1 21 4v12a1 1 0 0 1-1.6.8A13 13 0 0 0 11 14H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z" }],
    ["path", { d: "M6 14a12 12 0 0 0 2.4 7.2 2 2 0 0 0 3.2-2.4A8 8 0 0 1 10 14" }],
    ["path", { d: "M8 6v8" }],
  ],
  "pen-line": [
    ["path", { d: "M13 21h8" }],
    ["path", { d: "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" }],
  ],
  dices: [
    ["rect", { width: 12, height: 12, x: 2, y: 10, rx: 2, ry: 2 }],
    ["path", { d: "m17.92 14 3.5-3.5a2.24 2.24 0 0 0 0-3l-5-4.92a2.24 2.24 0 0 0-3 0L10 6" }],
    ["path", { d: "M6 18h.01" }],
    ["path", { d: "M10 14h.01" }],
    ["path", { d: "M15 6h.01" }],
    ["path", { d: "M18 9h.01" }],
  ],
  "badge-check": [
    ["path", { d: "M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z" }],
    ["path", { d: "m16 9-5.5 5.5L8 12" }],
  ],
  sparkles: [
    ["path", { d: "M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z" }],
    ["path", { d: "M20 2v4" }],
    ["path", { d: "M22 4h-4" }],
    ["circle", { cx: 4, cy: 20, r: 2 }],
  ],
  star: [
    ["path", { d: "M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z" }],
  ],
  zap: [
    ["path", { d: "M15.914 4a1.5 1.5 0 00-2.474-1.561l-9 9A1.5 1.5 0 005.5 14h4.002a.5.5 0 01.471.666L8.086 20a1.5 1.5 0 002.475 1.56l9-9A1.5 1.5 0 0018.5 10h-3.997a.5.5 0 01-.472-.667z" }],
  ],
  heart: [
    ["path", { d: "M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5" }],
  ],
  flame: [
    ["path", { d: "M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4" }],
  ],
  sparkle: [
    ["path", { d: "M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z" }],
  ],
  "message-circle": [
    ["path", { d: "M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719" }],
  ],
  moon: [
    ["path", { d: "M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401" }],
  ],
  ghost: [
    ["path", { d: "M15 10v1" }],
    ["path", { d: "M7.528 20.472a1.6 1.6 0 012.277 0l1.057 1.056a1.6 1.6 0 002.276 0l1.057-1.056a1.6 1.6 0 012.277 0l1.114 1.114a1.4 1.4 0 002.414-1V10a8 8 0 00-16 0v10.586a1.4 1.4 0 002.414 1z" }],
    ["path", { d: "M9 10v1" }],
  ],
  menu: [
    ["path", { d: "M4 5h16" }],
    ["path", { d: "M4 12h16" }],
    ["path", { d: "M4 19h16" }],
  ],
} as const satisfies Record<string, readonly LucideNode[]>;

export type LucideGlyphName = keyof typeof LUCIDE_NODES;

export type LucideName = LegacyLucideName | LucideGlyphName;

type IconProps = {
  name: LucideName;
  size?: number;
  color?: string;
  strokeWidth?: number;
};

type Stroke = {
  stroke: string;
  strokeWidth: number;
  strokeLinecap: "round";
  strokeLinejoin: "round";
  fill: "none";
};

function strokeOf(color: string, strokeWidth: number): Stroke {
  return {
    stroke: color,
    strokeWidth,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    fill: "none",
  };
}

/**
 * A glyph's elements with Lucide's stroke, for composing inside an existing
 * `<Svg>` (24-unit box). `opacity` fades the stroke without a group layer.
 */
export function LucideNodes({
  nodes,
  color,
  strokeWidth = 2,
  opacity,
}: {
  nodes: readonly LucideNode[];
  color: string;
  strokeWidth?: number;
  opacity?: number;
}) {
  const p = { ...strokeOf(color, strokeWidth), ...(opacity === undefined ? null : { strokeOpacity: opacity }) };
  return (
    <>
      {nodes.map((node, index) => {
        switch (node[0]) {
          case "path":
            return <Path key={index} d={node[1].d} {...p} />;
          case "circle":
            return <Circle key={index} cx={node[1].cx} cy={node[1].cy} r={node[1].r} {...p} />;
          case "line":
            return <Line key={index} x1={node[1].x1} x2={node[1].x2} y1={node[1].y1} y2={node[1].y2} {...p} />;
          case "rect":
            return (
              <Rect
                key={index}
                x={node[1].x}
                y={node[1].y}
                width={node[1].width}
                height={node[1].height}
                rx={node[1].rx}
                ry={node[1].ry}
                {...p}
              />
            );
          default:
            return null;
        }
      })}
    </>
  );
}

/**
 * A glyph's elements as one path. Stroked, one path is one outline, so where
 * its parts cross the coverage is counted once — unlike separate elements at
 * partial opacity, which darken wherever they overlap.
 */
export function lucidePathData(nodes: readonly LucideNode[]): string {
  return nodes
    .map((node) => {
      switch (node[0]) {
        case "path":
          return node[1].d;
        case "circle": {
          const { cx, cy, r } = node[1];
          return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
        }
        case "line": {
          const { x1, y1, x2, y2 } = node[1];
          return `M${x1} ${y1}L${x2} ${y2}`;
        }
        case "rect": {
          const { x, y, width, height, rx, ry } = node[1];
          return (
            `M${x + rx} ${y}H${x + width - rx}A${rx} ${ry} 0 0 1 ${x + width} ${y + ry}` +
            `V${y + height - ry}A${rx} ${ry} 0 0 1 ${x + width - rx} ${y + height}` +
            `H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + height - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}z`
          );
        }
        default:
          return "";
      }
    })
    .join("");
}

function isGlyphName(name: LucideName): name is LucideGlyphName {
  return Object.prototype.hasOwnProperty.call(LUCIDE_NODES, name);
}

export function LucideIcon({ name, size = 24, color = "#ffffff", strokeWidth = 2 }: IconProps) {
  const branded = isGradientIconColor(color);
  const strokeColor = branded ? "url(#whisper-brand-icon-gradient)" : color;
  const defs = branded ? (
    <Defs>
      <SvgLinearGradient id="whisper-brand-icon-gradient" x1="0%" y1="50%" x2="100%" y2="50%">
        <Stop offset="0%" stopColor={BRAND_GRADIENT[0]} />
        <Stop offset="50%" stopColor={BRAND_GRADIENT[1]} />
        <Stop offset="100%" stopColor={BRAND_GRADIENT[1]} />
      </SvgLinearGradient>
    </Defs>
  ) : null;

  if (isGlyphName(name)) {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        {defs}
        <LucideNodes nodes={LUCIDE_NODES[name]} color={strokeColor} strokeWidth={strokeWidth} />
      </Svg>
    );
  }
  const p = strokeOf(strokeColor, strokeWidth);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {defs}
      {name === "users-2" ? (
        <>
          <Path d="M18 21a8 8 0 0 0-16 0" {...p} />
          <Circle cx={10} cy={8} r={5} {...p} />
          <Path d="M22 20c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3" {...p} />
        </>
      ) : null}
      {name === "gamepad-2" ? (
        <>
          <Line x1={6} x2={10} y1={11} y2={11} {...p} />
          <Line x1={8} x2={8} y1={9} y2={13} {...p} />
          <Line x1={15} x2={15.01} y1={12} y2={12} {...p} />
          <Line x1={18} x2={18.01} y1={10} y2={10} {...p} />
          <Path
            d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z"
            {...p}
          />
        </>
      ) : null}
      {name === "newspaper" ? (
        <>
          <Path d="M15 18h-5" {...p} />
          <Path d="M18 14h-8" {...p} />
          <Path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-4 0v-9a2 2 0 0 1 2-2h2" {...p} />
          <Rect width={8} height={4} x={10} y={6} rx={1} {...p} />
        </>
      ) : null}
      {name === "message-square-diff" ? (
        <>
          <Path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z" {...p} />
          <Path d="M10 15h4" {...p} />
          <Path d="M10 9h4" {...p} />
          <Path d="M12 7v4" {...p} />
        </>
      ) : null}
      {name === "headphones" ? (
        <Path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3" {...p} />
      ) : null}
      {name === "help-circle" ? (
        <>
          <Circle cx={12} cy={12} r={10} {...p} />
          <Path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" {...p} />
          <Path d="M12 17h.01" {...p} />
        </>
      ) : null}
      {name === "scroll-text" ? (
        <>
          <Path d="M15 12h-5" {...p} />
          <Path d="M15 8h-5" {...p} />
          <Path d="M19 17V5a2 2 0 0 0-2-2H4" {...p} />
          <Path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3" {...p} />
        </>
      ) : null}
      {name === "lock" ? (
        <>
          <Rect width={18} height={11} x={3} y={11} rx={2} ry={2} {...p} />
          <Path d="M7 11V7a5 5 0 0 1 10 0v4" {...p} />
        </>
      ) : null}
      {name === "file-text" ? (
        <>
          <Path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" {...p} />
          <Path d="M14 2v4a2 2 0 0 0 2 2h4" {...p} />
          <Path d="M10 9H8" {...p} />
          <Path d="M16 13H8" {...p} />
          <Path d="M16 17H8" {...p} />
        </>
      ) : null}
      {name === "chevron-right" ? <Path d="m9 18 6-6-6-6" {...p} /> : null}
      {name === "arrow-right" ? (
        <>
          <Path d="M5 12h14" {...p} />
          <Path d="m12 5 7 7-7 7" {...p} />
        </>
      ) : null}
      {name === "user-plus" ? (
        <>
          <Path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" {...p} />
          <Circle cx={9} cy={7} r={4} {...p} />
          <Line x1={19} x2={19} y1={8} y2={14} {...p} />
          <Line x1={22} x2={16} y1={11} y2={11} {...p} />
        </>
      ) : null}
      {name === "check" ? <Path d="M20 6 9 17l-5-5" {...p} /> : null}
      {name === "loader-2" ? <Path d="M21 12a9 9 0 1 1-6.219-8.56" {...p} /> : null}
    </Svg>
  );
}
