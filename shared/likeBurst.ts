/**
 * One like throws this fountain off the icon. Every heart has its own path so
 * the burst reads as many hearts, not one glyph swelling in place.
 * Coordinates are the resting offset in px from the icon centre.
 */
export type LikeBurstHeart = {
  x: number;
  y: number;
  rotate: number;
  delay: number;
  size: number;
};

export const LIKE_BURST_HEARTS: readonly LikeBurstHeart[] = [
  { x: -28, y: -72, rotate: -32, delay: 0, size: 14 },
  { x: -12, y: -100, rotate: -14, delay: 40, size: 18 },
  { x: 4, y: -118, rotate: -4, delay: 10, size: 16 },
  { x: 20, y: -104, rotate: 12, delay: 55, size: 22 },
  { x: 38, y: -84, rotate: 22, delay: 18, size: 15 },
  { x: 56, y: -62, rotate: 32, delay: 70, size: 13 },
  { x: 70, y: -40, rotate: 38, delay: 28, size: 11 },
  { x: -20, y: -46, rotate: -28, delay: 62, size: 12 },
  { x: 8, y: -64, rotate: 6, delay: 80, size: 14 },
  { x: 28, y: -50, rotate: 16, delay: 36, size: 12 },
  { x: 14, y: -82, rotate: 8, delay: 22, size: 13 },
  { x: 46, y: -108, rotate: 18, delay: 48, size: 17 },
];
