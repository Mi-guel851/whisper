/**
 * THE BRAND WORDMARK, AS VECTOR GEOMETRY.
 *
 * This is the previous share-card artwork — the blocky WHISPER lettering —
 * traced from the shipped brand asset (`whisper-native/assets/
 * share-card-wordmark.png`, the same art as the deleted
 * `share-wordmark-dark.png`) into a single SVG path: 10 subpaths (7 glyphs,
 * the i's dot, and the P/R counters), 93 points, ~660 bytes of text.
 *
 * Why geometry and not the image, and not plain text:
 * - The PNG was the original bug: web fetched it over the network on first
 *   open, native decoded it asynchronously through expo-image, twice per
 *   sheet (preview + off-screen capture frame), so the signature popped in
 *   late under the card.
 * - Plain system-font text fixed the pop-in but lost the brand: the user
 *   asked for the previous wordmark back, smaller.
 * - A path paints in the same frame as the card on both platforms — no
 *   fetch, no decode, nothing to preload — html2canvas rasterizes the inline
 *   SVG into the exported JPEG exactly as previewed, and react-native-svg
 *   is captured by view-shot identically. It is also plain text in the repo,
 *   so it travels through the text-only GitHub push channel; no binary.
 *
 * The fill is white on the share plate, which is always black in both dark
 * themes, so the mark is already black-and-white safe in mono — there is no
 * colour in it to leak.
 */
export const SHARE_WORDMARK_VIEWBOX = "0 0 663 166";
export const SHARE_WORDMARK_ASPECT = 166 / 663;
/**
 * Rendered width in 1080-wide story-canvas units. The old PNG rendered 300
 * wide (~89 tall) and shouted over the prompt; 190 (~48 tall) is a quiet
 * signature that still reads as the brand at story size. Both platforms and
 * both card templates use this one number so preview and export agree.
 */
export const SHARE_WORDMARK_WIDTH = 190;
export const SHARE_WORDMARK_PATH =
  "M206 0L223 1L220 153L190 153L190 119L164 118L164 166L133 165L129 10L163 9L164 90L188 89L187 1Z" +
  "M367 1L457 7L457 80L431 104L400 105L397 166L364 166Z" +
  "M29 2L38 2L39 122L50 78L81 76L89 98L93 8L126 9L114 161L80 161L66 126L54 163L14 163L0 5Z" +
  "M349 3L359 3L359 36L298 39L297 50L299 60L359 87L360 162L267 164L267 129L327 129L326 114L267 86L268 9Z" +
  "M550 4L555 5L556 42L496 46L495 48L495 66L531 67L535 99L493 100L493 107L495 122L552 120L556 164L463 159L461 8Z" +
  "M617 6L649 6L646 95L629 95L629 97L663 160L623 163L593 105L595 163L561 165L562 8Z" +
  "M226 7L262 7L262 42L227 43Z" +
  "M402 35L400 36L400 69L420 68L428 62L428 36Z" +
  "M593 39L592 69L618 71L619 40Z" +
  "M254 47L263 48L262 158L232 159L225 49Z";
