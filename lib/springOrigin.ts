export type SpringOrigin = { x: number; y: number; width: number; height: number; at: number };
let origin: SpringOrigin | null = null;
export function rememberSpringOrigin(element: HTMLElement) {
 const rect = element.getBoundingClientRect();
 if (rect.width > 0 && rect.height > 0) origin = { x: rect.x, y: rect.y, width: rect.width, height: rect.height, at: performance.now() };
}
export function latestSpringOrigin(): SpringOrigin | null { const current = origin; origin = null; return current && performance.now() - current.at < 1200 ? current : null; }
