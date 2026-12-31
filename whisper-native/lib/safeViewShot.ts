/**
 * Guarded react-native-view-shot: its spec runs
 * TurboModuleRegistry.getEnforcing("RNViewShot") at evaluation, and static
 * imports reached the feed via ShareMessageCard. Lazy-require on capture.
 */
type ViewShot = typeof import("react-native-view-shot");
let cached: ViewShot | null | undefined;
function load(): ViewShot | null {
  if (cached !== undefined) return cached;
  try {
    cached = require("react-native-view-shot") as ViewShot;
  } catch {
    cached = null;
  }
  return cached;
}

export const captureRef: ViewShot["captureRef"] = ((...args: unknown[]) => {
  const mod = load();
  if (!mod) return Promise.reject(new Error("Capture unavailable in this binary."));
  return (mod.captureRef as (...a: unknown[]) => unknown)(...args);
}) as ViewShot["captureRef"];

export const releaseCapture: ViewShot["releaseCapture"] = ((...args: unknown[]) => {
  try {
    return (load()?.releaseCapture as ((...a: unknown[]) => unknown) | undefined)?.(...args);
  } catch {
    return undefined;
  }
}) as ViewShot["releaseCapture"];
