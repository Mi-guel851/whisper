import Svg, { Circle, Line, Path, Rect } from "react-native-svg";

/**
 * The Lucide glyphs the web Discover page imports from `lucide-react@1.23`.
 *
 * `Users2`, `HelpCircle` and `Loader2` are aliases in that package
 * (`users-round`, `circle-question-mark`, `loader-circle`). The paths below
 * are those alias targets, so a native tile draws the same mark the website
 * does. Stroke defaults match Lucide: 24-box, round caps, width 2.
 */

export type LucideName =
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

export function LucideIcon({ name, size = 24, color = "#ffffff", strokeWidth = 2 }: IconProps) {
  const p = strokeOf(color, strokeWidth);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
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
