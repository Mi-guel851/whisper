import Svg, { Circle, Path, Rect } from "react-native-svg";

/** The same 24px stroke geometry used by Lucide in the web ceremony. */
export function HintCeremonyGlyph({ kind, size, color }: { kind: "lock" | "open" | "pin" | "shield"; size: number; color: string }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    {kind === "lock" || kind === "open" ? <><Rect x={3} y={11} width={18} height={11} rx={2} /><Path d={kind === "lock" ? "M7 11V7a5 5 0 0 1 10 0v4" : "M7 11V7a5 5 0 0 1 9.9-1"} /></> : null}
    {kind === "pin" ? <><Path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" /><Circle cx={12} cy={10} r={3} /></> : null}
    {kind === "shield" ? <><Path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" /><Path d="m9 12 2 2 4-4" /></> : null}
  </Svg>;
}
