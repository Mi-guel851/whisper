/** Window dimensions are already density-independent. Keep the same native
 * token sizes as other pages; RN handles system font scaling separately. */
export function discoverDensity(_width: number) { return 1; }
const dimensions = new Set(['width','height','minWidth','maxWidth','minHeight','maxHeight','padding','paddingTop','paddingBottom','paddingLeft','paddingRight','paddingHorizontal','paddingVertical','margin','marginTop','marginBottom','marginLeft','marginRight','marginHorizontal','marginVertical','gap','rowGap','columnGap','borderRadius','borderTopLeftRadius','borderTopRightRadius','borderBottomLeftRadius','borderBottomRightRadius','fontSize','lineHeight','letterSpacing','top','bottom','left','right']);
export function compactDiscoverStyles<T extends Record<string, object>>(styles: T, density: number): T {
  return Object.fromEntries(Object.entries(styles).map(([name, style]) => [name, Object.fromEntries(Object.entries(style).map(([key,value]) => [key, dimensions.has(key) && typeof value === 'number' ? value * density : value]))])) as T;
}
/** CSS 145deg expressed in Expo's normalized rectangle coordinates. */
export function discoverGradient(width: number, height: number) {
  if (![width,height].every(n=>Number.isFinite(n)&&n>0)) return {start:{x:0,y:0},end:{x:1,y:1}};
  const angle=145*Math.PI/180,x=Math.sin(angle),y=-Math.cos(angle),length=Math.abs(width*x)+Math.abs(height*y);
  return {start:{x:.5-x*length/(2*width),y:.5-y*length/(2*height)},end:{x:.5+x*length/(2*width),y:.5+y*length/(2*height)}};
}
/** The web People-card "+ Add": `linear-gradient(135deg, --theme-accent-from,
 *  --theme-accent-purple)` — cyan into the brand purple, not a flat violet pair. */
export const DISCOVER_CONTROL_GRADIENT = ['#22d3ee','#a855f7'] as const;
