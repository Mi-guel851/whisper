/** Layout uses window dp, which already reflects Android density/display size.
 * Fill phone windows; only wide tablet/landscape windows get a reading cap. */
export const CONTENT_MAX_WIDTH = 720;
export function discoverLayout(width: number, fontScale = 1) {
  const frameWidth = Math.min(Math.max(0, width), CONTENT_MAX_WIDTH);
  return {
    frameWidth,
    tileWidth: frameWidth >= 560 ? Math.min(320, (frameWidth - 44) / 2) : Math.min(244, Math.max(0, frameWidth - 32)),
    personWidth: Math.min(220, Math.max(150, (frameWidth - 44) / 2.5)),
    tileHeight: Math.ceil(118 * Math.max(1, fontScale)),
  };
}
