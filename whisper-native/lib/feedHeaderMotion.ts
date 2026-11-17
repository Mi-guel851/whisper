/** Finger-up/content-down hides; reversing reveals. Clamp bounce and short
 * lists so overscroll never flips the chrome. Executed by a UI worklet. */
export function nextHeaderOffset(previousY: number, nextY: number, hidden: number, height: number, maxScroll: number, locked = false) {
  "worklet";
  const y = Math.max(0, Math.min(Math.max(0, maxScroll), nextY));
  const before = Math.max(0, Math.min(Math.max(0, maxScroll), previousY));
  return { y, hidden: locked || y <= 0 ? 0 : Math.max(0, Math.min(Math.max(0, height), hidden + y - before)) };
}
