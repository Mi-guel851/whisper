import { useCallback, useEffect, useMemo, useRef } from "react";
import type { LayoutChangeEvent, View } from "react-native";

import { getReducedMotion } from "./reducedMotion";
import {
  beginMorph,
  registerMorphTarget,
  type MorphKind,
} from "./sharedMorph";

/**
 * The two ends of a shared-element morph (lib/sharedMorph.ts owns the
 * decisions and the store; components/SharedMorph.tsx owns the clone's
 * paint). These live in lib, not components, because they are hooks and
 * tap-time helpers with no visual surface of their own.
 */

export type MorphInput = {
  kind: MorphKind;
  tag: string;
  radius: number;
  targetKey: string | null;
  targetRadius: number;
  authorId?: string | null;
  imageUrl?: string | null;
  avatarSize?: number;
  title?: string;
  body?: string;
};

/**
 * Measure a source element and begin its morph. Fire-and-forget: the
 * caller navigates immediately, in the same tap, whether or not a clone
 * ever paints. A missing/unmeasurable source is a silent fallback.
 */
export function measureAndMorph(
  source: View | null | undefined,
  input: MorphInput,
  window: { width: number; height: number }
): void {
  if (!source || getReducedMotion()) return;
  try {
    source.measureInWindow((x, y, width, height) => {
      beginMorph(
        { ...input, source: { x, y, width, height } },
        { reduced: getReducedMotion(), window }
      );
    });
  } catch {
    /* A detached/recycled source simply does not morph. */
  }
}

/**
 * Destination half: register where this screen's shared element sits.
 * Returns an `onLayout` to spread on the element's wrapper (with a ref so
 * the rect is in window coordinates, matching the source measurement).
 * Re-registers on layout changes (rotation, font scale) and unregisters
 * on unmount or when the key changes (a profile screen reused for another
 * user must not answer the previous user's morph).
 */
export function useMorphTarget(key: string | null) {
  const ref = useRef<View>(null);
  const unregister = useRef<(() => void) | null>(null);
  const measure = useCallback(() => {
    if (!key) return;
    ref.current?.measureInWindow((x, y, width, height) => {
      if (width <= 0 || height <= 0) return;
      unregister.current?.();
      unregister.current = registerMorphTarget(key, { x, y, width, height });
    });
  }, [key]);
  const onLayout = useCallback(
    (_event: LayoutChangeEvent) => {
      measure();
    },
    [measure]
  );
  useEffect(() => {
    measure();
    return () => {
      unregister.current?.();
      unregister.current = null;
    };
  }, [measure]);
  /* Stable identity: callers put this in memo deps (the profile header
     chrome), and a fresh object per render would rebuild that subtree. */
  return useMemo(() => ({ ref, onLayout }), [onLayout]);
}
