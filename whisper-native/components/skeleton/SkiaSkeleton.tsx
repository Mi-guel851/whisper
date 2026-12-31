import React, { useCallback, useMemo, useState } from "react";
import { View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import {
  cancelAnimation,
  Easing,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { useSkiaCanvases } from "@/components/skia/loadSkiaCanvases";
import {
  decideSkiaSurface,
  skiaSkeletonPalette,
  type SkeletonShape,
} from "@/lib/skiaFinesse";
import { PALETTE_ID } from "@/lib/theme";
import { useFocusedAnimation } from "@/lib/useFocusedAnimation";

/**
 * One-canvas Skia shimmer for a whole skeleton screen (Phase C finesse).
 *
 * Where it pays: the feed and inbox loading states used to be dozens of
 * pulse-animated boxes. Here a single Canvas paints every placeholder shape
 * plus one travelling sheen band, driven by one UI-thread shared value —
 * no per-box animations, no per-frame JS. The sweep pauses off-focus, in
 * the background, and under reduced motion (useFocusedAnimation, the same
 * lifecycle the pulse provider uses).
 *
 * Fallback is total: until Skia loads, if it fails to load, or when reduced
 * motion is on, the caller-provided pulse skeleton renders instead, with
 * identical geometry (lib/skiaFinesse.ts mirrors the preset layouts), so
 * the swap never shifts the page and a broken Skia can never blank a
 * loading screen.
 */
export function SkiaSkeleton({
  build,
  pad,
  fallback,
  style,
}: {
  /** Shapes + total height for a measured content width. Pure; see lib. */
  build: (width: number) => { height: number; shapes: SkeletonShape[] };
  /** Padding the fallback region applies, mirrored around the canvas. */
  pad: number;
  fallback: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const canvases = useSkiaCanvases(!reduced);
  const [width, setWidth] = useState(0);
  const progress = useSharedValue(0);

  const start = useCallback(() => {
    progress.value = 0;
    progress.value = withRepeat(withTiming(1, { duration: 1400, easing: Easing.linear }), -1, false);
  }, [progress]);
  const stop = useCallback(() => {
    cancelAnimation(progress);
    progress.value = 0;
  }, [progress]);
  useFocusedAnimation(start, stop, !!canvases && width > 0);

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const next = event.nativeEvent.layout.width - pad * 2;
      if (next > 0) setWidth((current) => (Math.abs(current - next) > 0.5 ? next : current));
    },
    [pad]
  );

  const built = useMemo(() => (width > 0 ? build(width) : null), [build, width]);
  const decision = decideSkiaSurface({
    skiaLoaded: !!canvases,
    reducedMotion: reduced,
    width,
    height: built?.height ?? 0,
  });

  if (decision.paint !== "skia" || !canvases || !built) {
    return (
      <View onLayout={onLayout} style={style}>
        {fallback}
      </View>
    );
  }

  const { SkeletonShimmerCanvas } = canvases;
  return (
    <View
      onLayout={onLayout}
      style={[{ padding: pad }, style]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <SkeletonShimmerCanvas
        shapes={built.shapes}
        width={width}
        height={built.height}
        palette={skiaSkeletonPalette(PALETTE_ID)}
        progress={progress}
      />
    </View>
  );
}
