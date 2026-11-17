export type BubblePaint = { colors: [string, string]; ink: string; rim?: string };
type RGB = [number, number, number];
function rgb(value: string, backdrop: RGB): RGB {
  const hex = value.match(/^#([\da-f]{6}|[\da-f]{3})$/i);
  if (hex) { const h = hex[1].length === 3 ? [...hex[1]].map(x => x + x).join("") : hex[1]; return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)) as RGB; }
  const match = value.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/);
  if (!match) return backdrop;
  const alpha = Math.max(0, Math.min(1, Number(match[4] ?? 1)));
  return [1, 2, 3].map((i) => Math.round(Math.min(255, Number(match[i])) * alpha + backdrop[i - 1] * (1 - alpha))) as RGB;
}
function luminance(color: RGB) {
  const linear = color.map(v => { const s = v / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; });
  return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
}
export function contrastRatio(a: RGB, b: RGB) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); }
function worst(stops: [RGB, RGB], ink: RGB) {
  let ratio = Infinity;
  for (let i = 0; i <= 16; i++) ratio = Math.min(ratio, contrastRatio(stops[0].map((v, n) => v + (stops[1][n] - v) * i / 16) as RGB, ink));
  return ratio;
}
const hex = (c: RGB) => "#" + c.map(v => Math.round(v).toString(16).padStart(2, "0")).join("");
/** Foreground follows the painted gradient, never the app's button contrast.
 * Mixed bright/dark ramps receive the smallest darkening needed for AA text. */
function computeBubble(colors: [string, string], canvas: string): BubblePaint {
  const backdrop = rgb(canvas, [0, 0, 0]);
  const translucent = colors.some(color => {
    const alpha = color.match(/,\s*([\d.]+)\s*\)$/);
    return /^rgba\(/i.test(color) && alpha !== null && Number(alpha[1]) < 1;
  });
  let rim: string | undefined;
  if (translucent) {
    // Glass needs an actual material surface in light mode, rather than white
    // alpha composited onto an almost-white wallpaper. Keep it opaque and
    // inexpensive; a soft ramp/rim provides depth without per-bubble blur.
    const light = luminance(backdrop) > .45;
    colors = light ? ["#DEDCE8", "#CEC9DF"] : ["#363544", "#252431"];
    rim = light ? "#B6A9CC" : "#5F5A72";
  }
  let stops = colors.map(c => rgb(c, backdrop)) as [RGB, RGB];
  const painted = colors.some(c => c.startsWith("rgba")) ? stops.map(hex) as [string, string] : colors;
  const white: RGB = [255, 255, 255], black: RGB = [0, 0, 0];
  if (worst(stops, white) >= 4.5) return { colors: painted, ink: "#FFFFFF", rim };
  if (worst(stops, black) >= 4.5) return { colors: painted, ink: "#000000", rim };
  const original = stops;
  for (let amount = .02; amount <= 1; amount += .02) {
    stops = original.map(c => c.map(v => Math.round(v * (1 - amount))) as RGB) as [RGB, RGB];
    if (worst(stops, white) >= 4.5) break;
  }
  return { colors: stops.map(hex) as [string, string], ink: "#FFFFFF", rim };
}

// A long thread paints the same few catalogue ramps. Bound shared work across
// recycled rows rather than resampling the gradient for every mounted bubble.
const paints = new Map<string, BubblePaint>();
export function readableBubble(colors: [string, string], canvas: string) {
  const key = `${canvas}|${colors[0]}|${colors[1]}`;
  const existing = paints.get(key);
  if (existing) return existing;
  const paint = computeBubble(colors, canvas);
  if (paints.size >= 64) paints.delete(paints.keys().next().value!);
  paints.set(key, paint);
  return paint;
}
