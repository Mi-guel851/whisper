import { useEffect, useRef, useState, type ReactNode } from "react";
import { PixelRatio, View } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useDerivedValue, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import type { SkImage, SkRuntimeEffect } from "@shopify/react-native-skia";
import { acquireDust, canDustSnapshot, DUST_DURATION_MS, MAX_DUST_PIXELS } from "@/lib/chatMotion";


export function DissolveRow({ dissolving, active, plainText, mine, children }: {
  dissolving: boolean; active: boolean; plainText: boolean; mine: boolean; children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const node = useRef<View>(null);
  const bounds = useRef({ width: 0, height: 0 });
  const height = useSharedValue(0), progress = useSharedValue(0);
  const [snapshot, setSnapshot] = useState<{ image: SkImage; width: number; height: number; source: SkRuntimeEffect; render: typeof import("./TextDustCanvas").TextDustCanvas } | null>(null);
  useEffect(() => {
    if (!dissolving) { progress.value = 0; return; }
    if (reduced || !active) { progress.value = 1; return; }
    if (progress.value >= 1) return;
    let alive = true, accepted = false;
    const captureDeadline = Date.now() + 100;
    const release = canDustSnapshot(bounds.current.width, bounds.current.height, PixelRatio.get(), plainText) ? acquireDust() : null;
    let captured: SkImage | null = null;
    // Bounded capture window; a slow native response must never delay deletion.
    const deadline = setTimeout(() => { accepted = true; }, 100);
    if (release && node.current) {
      // Initialize Skia only for an eligible deletion, never on chat open/typing.
      void import("./TextDustCanvas").then(async engine => {
        if (!alive || accepted || Date.now() > captureDeadline) return;
        const result = await engine.captureTextDust(node);
        if (!result) return;
        if (!alive || accepted || Date.now() > captureDeadline || result.image.width() * result.image.height() > MAX_DUST_PIXELS) { result.image.dispose(); return; }
        accepted = true; clearTimeout(deadline); captured = result.image;
        setSnapshot({ ...result, ...bounds.current, render: engine.TextDustCanvas });
      }).catch(() => {});
    }
    progress.value = withTiming(1, { duration: DUST_DURATION_MS, easing: Easing.linear });
    return () => {
      alive = false; clearTimeout(deadline); cancelAnimation(progress);
      setSnapshot(null); captured?.dispose(); release?.();
    };
  }, [dissolving, active, reduced, plainText, height, progress]);
  const frame = useAnimatedStyle(() => {
    if (progress.value <= 0 || height.value <= 0) return {};
    const collapse = Math.max(0, (progress.value - .72) / .28);
    return { height: height.value * (1 - collapse), overflow: "hidden" as const };
  });
  const live = useAnimatedStyle(() => ({ opacity: 1 - Math.min(1, progress.value / .8), transform: [{ translateY: -4 * progress.value }] }));
  const width = snapshot?.width ?? 1, snapshotHeight = snapshot?.height ?? 1;
  const uniforms = useDerivedValue(() => ({ progress: progress.value, size: [width, snapshotHeight], direction: mine ? -1 : 1 }));
  return <Animated.View style={frame} pointerEvents={dissolving ? "none" : "auto"} onLayout={dissolving ? undefined : event => {
    if (!dissolving) { bounds.current = event.nativeEvent.layout; height.value = event.nativeEvent.layout.height; }
  }}>
    <Animated.View ref={node} collapsable={false} style={snapshot ? { opacity: 0 } : live}>{children}</Animated.View>
    {snapshot && active && !reduced ? <snapshot.render image={snapshot.image} source={snapshot.source} width={snapshot.width} height={snapshot.height} uniforms={uniforms} /> : null}
  </Animated.View>;
}
