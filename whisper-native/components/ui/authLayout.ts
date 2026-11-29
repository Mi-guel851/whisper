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
    ? { columnPaddingX: 20, columnPaddingY: 8, titleSize: 30 }
    : { columnPaddingX: 4, columnPaddingY: 8, titleSize: 36 };
}

/** Keep every control point and its halo inside the measured safe viewport.
 * A cubic lies inside its control-point hull, so the rim cannot cross the
 * status bar, including on short landscape/keyboard viewports. */
export function authWireGeometry(width: number, height: number) {
  const w = Math.max(1, Number.isFinite(width) ? width : 1);
  const h = Math.max(1, Number.isFinite(height) ? height : 1);
  const wire = (mapY: (n: number) => number) => {
    const x = (n: number) => (n * w / 1440).toFixed(1);
    const y = (n: number) => mapY(n).toFixed(1);
    return `M0 ${y(120)} C ${x(240)} ${y(20)}, ${x(480)} ${y(170)}, ${x(720)} ${y(90)} S ${x(1200)} ${y(10)}, ${x(1440)} ${y(70)}`;
  };
  const padding = Math.min(8, h / 4);
  const depth = Math.min(32, Math.max(0, h / 2 - padding * 2));
  return {
    width: w, height: h, scale: w / 1440,
    top: wire(n => padding + n * depth / 180),
    bottom: wire(n => h - padding - n * depth / 180),
  };
}

/** A still resting form, with accessible overflow for small screens/large text. */
export function authViewportLayout(viewport: number, content: number, keyboard: boolean, fontScale: number) {
  // Content size never changes while typing or revealing a password rule.
  // Long forms use compact steps; true overflow remains accessible in-band.
  const scale = 1;
  return { scale, scrollEnabled: keyboard || content > viewport + 1 };

}
export const AUTH_RIM_INSET = 48;
