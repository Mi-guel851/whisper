import { discoverDensity } from "./discoverPresentation";
/** Layout uses window dp, which already reflects Android density/display size.
 * Fill phone windows; only wide tablet/landscape windows get a reading cap. */
export const CONTENT_MAX_WIDTH = 720;
const DISCOVER_MAX_WIDTH = 1180;
export function discoverLayout(width: number, fontScale = 1) {
  const frameWidth = Math.min(Math.max(0, width), DISCOVER_MAX_WIDTH);
  const density = discoverDensity(frameWidth);
  return {
    density,
    frameWidth,
    tileWidth: frameWidth >= 768 ? (frameWidth - 60) / 3 : Math.min(frameWidth >= 640 ? 300 : 272 * density, Math.max(0, frameWidth - 32)),
    personWidth: Math.min(152 * density * Math.max(1, fontScale), Math.max(0, frameWidth - 32)),
    tileHeight: Math.ceil(198 * density * Math.max(1, fontScale)),
  };
}
