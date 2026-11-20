import Svg, { Circle, Path, Rect } from "react-native-svg";

/**
 * The lucide marks the web auth screens actually draw (Mail, Lock, KeyRound,
 * ShieldCheck, and the rest). Ionicons outlines are a different family — a
 * field that should carry the web's lock was reading as a different control.
 */
export type AuthIconName =
  | "mail"
  | "lock"
  | "arrow-right"
  | "key-round"
  | "at-sign"
  | "chevron-left"
  | "chevron-down"
  | "shield-check"
  | "life-buoy"
  | "eye"
  | "eye-off"
  | "check"
  | "x"
  | "log-out";

type IconProps = {
  name: AuthIconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
};

export function AuthIcon({ name, size = 18, color = "#ffffff", strokeWidth = 2 }: IconProps) {
  const stroke = {
    fill: "none" as const,
    stroke: color,
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === "mail" ? (
        <>
          <Rect width={20} height={16} x={2} y={4} rx={2} {...stroke} />
          <Path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" {...stroke} />
        </>
      ) : null}
      {name === "lock" ? (
        <>
          <Rect width={18} height={11} x={3} y={11} rx={2} ry={2} {...stroke} />
          <Path d="M7 11V7a5 5 0 0 1 10 0v4" {...stroke} />
        </>
      ) : null}
      {name === "arrow-right" ? (
        <>
          <Path d="M5 12h14" {...stroke} />
          <Path d="m12 5 7 7-7 7" {...stroke} />
        </>
      ) : null}
      {name === "key-round" ? (
        <>
          <Path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z" {...stroke} />
          <Circle cx={16.5} cy={7.5} r={0.5} fill={color} />
        </>
      ) : null}
      {name === "at-sign" ? (
        <>
          <Circle cx={12} cy={12} r={4} {...stroke} />
          <Path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" {...stroke} />
        </>
      ) : null}
      {name === "chevron-left" ? <Path d="m15 18-6-6 6-6" {...stroke} /> : null}
      {name === "chevron-down" ? <Path d="m6 9 6 6 6-6" {...stroke} /> : null}
      {name === "shield-check" ? (
        <>
          <Path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" {...stroke} />
          <Path d="m9 12 2 2 4-4" {...stroke} />
        </>
      ) : null}
      {name === "life-buoy" ? (
        <>
          <Circle cx={12} cy={12} r={10} {...stroke} />
          <Path d="m4.93 4.93 4.24 4.24" {...stroke} />
          <Path d="m14.83 9.17 4.24-4.24" {...stroke} />
          <Path d="m14.83 14.83 4.24 4.24" {...stroke} />
          <Path d="m9.17 14.83-4.24 4.24" {...stroke} />
          <Circle cx={12} cy={12} r={4} {...stroke} />
        </>
      ) : null}
      {name === "eye" ? (
        <>
          <Path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" {...stroke} />
          <Circle cx={12} cy={12} r={3} {...stroke} />
        </>
      ) : null}
      {name === "eye-off" ? (
        <>
          <Path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" {...stroke} />
          <Path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" {...stroke} />
          <Path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" {...stroke} />
          <Path d="m2 2 20 20" {...stroke} />
        </>
      ) : null}
      {name === "check" ? <Path d="M20 6 9 17l-5-5" {...stroke} /> : null}
      {name === "x" ? (
        <>
          <Path d="M18 6 6 18" {...stroke} />
          <Path d="m6 6 12 12" {...stroke} />
        </>
      ) : null}
      {name === "log-out" ? (
        <>
          <Path d="m16 17 5-5-5-5" {...stroke} />
          <Path d="M21 12H9" {...stroke} />
          <Path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" {...stroke} />
        </>
      ) : null}
    </Svg>
  );
}

/** Ionicons names the auth fields already pass, drawn as the web's lucide mark. */
export function authIconForIon(name: string): AuthIconName | null {
  switch (name) {
    case "mail-outline":
      return "mail";
    case "lock-closed-outline":
      return "lock";
    case "at-outline":
      return "at-sign";
    case "key-outline":
      return "key-round";
    case "eye-outline":
      return "eye";
    case "eye-off-outline":
      return "eye-off";
    case "arrow-forward":
      return "arrow-right";
    case "chevron-back":
      return "chevron-left";
    case "chevron-down":
      return "chevron-down";
    case "shield-checkmark-outline":
      return "shield-check";
    default:
      return null;
  }
}
