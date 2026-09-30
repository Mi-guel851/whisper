/** Five share targets must fit within the modal shell, including its padding. */
export function shareLayout(screenWidth: number, availableHeight: number) {
  const shellWidth = Math.max(1, screenWidth - 32);
  const contentWidth = Math.max(1, shellWidth - 26);
  const targetWidth = contentWidth / 5;
  const iconSize = Math.max(24, Math.min(48, Math.floor(targetWidth - 8)));
  const frameWidth = Math.max(1, Math.min(340, contentWidth - 4, Math.floor(Math.max(0, availableHeight) * 1080 / 1920)));
  return { iconSize, targetWidth, frameWidth };
}
