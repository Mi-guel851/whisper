import { useEffect, useState } from "react";

/**
 * Lazy, cached, failure-latching loader for the Skia canvas module.
 *
 * - Lazy: nothing here imports Skia, so cold start / instant open never pays
 *   for it; the first skeleton or voice surface to mount triggers the load.
 * - Cached: one module promise for the whole app — a chat full of voice
 *   bubbles loads Skia once, not once per bubble.
 * - Failure-latching: if the native module is missing/broken (old binary
 *   under a new OTA, Skia init failure), the failure is remembered and every
 *   surface keeps its non-Skia fallback instead of retrying per mount.
 */

export type SkiaCanvases = typeof import("./SkiaCanvases");

let pending: Promise<SkiaCanvases | null> | null = null;
let failed = false;

export function loadSkiaCanvases(): Promise<SkiaCanvases | null> {
  if (failed) return Promise.resolve(null);
  pending ??= import("./SkiaCanvases").catch(() => {
    failed = true;
    return null;
  });
  return pending;
}

/** The loaded canvas module, or null while loading / after a failure. */
export function useSkiaCanvases(enabled = true): SkiaCanvases | null {
  const [canvases, setCanvases] = useState<SkiaCanvases | null>(null);
  useEffect(() => {
    if (!enabled || canvases) return;
    let alive = true;
    void loadSkiaCanvases().then((loaded) => {
      if (alive && loaded) setCanvases(loaded);
    });
    return () => {
      alive = false;
    };
  }, [enabled, canvases]);
  return canvases;
}
