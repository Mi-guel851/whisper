/** CSS pixels translated to native layout points at the default text size.
 * globals.css: .auth-shell, .auth-card.max-w-md, .auth-card-inner.
 * Native text scaling remains enabled; longer/larger forms scroll naturally. */
export const AUTH_LAYOUT = {
  shellPaddingX: 16,
  shellPaddingY: 24,
  columnMaxWidth: 448,
  columnPaddingX: 4,
  columnPaddingY: 8,
  formTop: 28,
  fieldGap: 16,
  backBottom: 16,
  brandBottom: 20,
} as const;

/** globals.css's max-width:480px rule overrides the base column padding and
 * title size. Match the computed mobile layout, not only the desktop rules. */
export function authLayoutForWidth(width: number) {
  return width <= 480
    ? { columnPaddingX: 20, columnPaddingY: 28, titleSize: 30 }
    : { columnPaddingX: 4, columnPaddingY: 8, titleSize: 36 };
}

/** The exact web wire control points, mapped to the measured safe viewport.
 * Negative top points are clipped inside that viewport, never the status bar.
 * Bottom is the web's 1rem floor; the safe inset is outside this coordinate box. */
export function authWireGeometry(width: number, height: number) {
  const w = Math.max(1, Number.isFinite(width) ? width : 1);
  const h = Math.max(1, Number.isFinite(height) ? height : 1);
  const wire = (mapY: (n: number) => number) => {
    const x = (n: number) => (n * w / 1440).toFixed(1);
    const y = (n: number) => mapY(n).toFixed(1);
    return `M0 ${y(120)} C ${x(240)} ${y(20)}, ${x(480)} ${y(170)}, ${x(720)} ${y(90)} S ${x(1200)} ${y(10)}, ${x(1440)} ${y(70)}`;
  };
  return {
    width: w, height: h, scale: w / 1440,
    top: wire(n => -40 + n * 176 / 180),
    bottom: wire(n => h - 16 - n * 176 / 180),
  };
}
