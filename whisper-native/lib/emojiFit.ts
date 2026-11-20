/**
 * Color-emoji ink does not stay inside the em square. Noto (and the heavier
 * MIUI / HyperOS emoji face on Redmi) paints tears, drips and hearts outside
 * it. Two layout facts then shave that ink off:
 *
 *  - A view's width and height are density-independent and do not follow the
 *    system font scale. Text does. A 54×72 box around a 52px glyph clips the
 *    moment the reader picks a larger font, and on a high-density screen the
 *    bitmap already rounds a pixel past that box at the default size.
 *  - Android clips a Text to its own measured bounds, not to its parent. A
 *    bigger wrapper does nothing if the Text is still only as wide as the
 *    advance width.
 *
 * `emojiFrame` returns a square that already includes the font scale, already
 * has slack on every side, and never exceeds `maxBox` — so a glyph grows with
 * the reader's font and still fits the screen, however large or small the
 * density is. Draw the Text at `box` × `box` with `allowFontScaling={false}`
 * (the scale is already applied) or the system will scale it a second time.
 */

export type EmojiFrame = {
  fontSize: number;
  /** Equal to `box`, so the Text clip rect is the whole padded square. */
  lineHeight: number;
  box: number;
};

/** Padding on each side, as a fraction of the scaled font size. */
const SIDE = 0.24;

export function emojiFrame(baseSize: number, fontScale = 1, maxBox?: number): EmojiFrame {
  const scale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  const size = Math.max(1, baseSize) * scale;
  let box = size * (1 + SIDE * 2);
  let fontSize = size;
  if (maxBox && maxBox > 0 && box > maxBox) {
    const ratio = maxBox / box;
    box = maxBox;
    fontSize = size * ratio;
  }
  /* Ceil to a whole dp. A fractional box rounds down onto the ink at 2.75x
     and 3.5x, which is exactly the flat edge on a high-DPI phone. */
  const snappedBox = Math.max(1, Math.ceil(box));
  const snappedFont = Math.max(1, Math.min(snappedBox - 2, Math.floor(fontSize)));
  return { fontSize: snappedFont, lineHeight: snappedBox, box: snappedBox };
}

/** Mixed text that may contain an emoji. Both numbers scale together with the
 *  system font, so the ratio — not a fixed box — is what keeps the glyph whole. */
export const EMOJI_LINE_RATIO = 1.5;

export function emojiSafeLineHeight(fontSize: number): number {
  return Math.ceil(fontSize * EMOJI_LINE_RATIO);
}

/** Largest square that still fits a chat column. The transcript caps a bubble at
 *  560 and 80% of the window; stay under both so a huge font cannot push a
 *  glyph past the screen edge. */
export function emojiMaxBox(windowWidth: number): number | undefined {
  if (!(windowWidth > 0)) return undefined;
  return Math.max(36, Math.min(520, Math.floor((windowWidth - 24) * 0.78)));
}
