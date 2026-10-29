import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { SkeletonBox } from "@/components/skeleton/primitives";
import { Image, type ImageProps } from "expo-image";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View, type ImageStyle, type StyleProp, type ViewStyle } from "react-native";
import Animated, { cancelAnimation, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withTiming } from "react-native-reanimated";

import { COLORS } from "@/lib/theme";

/**
 * A decoded-image gate, not a prefetcher. Remote and local URIs are fetched
 * only by the mounted Image. Images stay hidden until the image view reports
 * onDisplay AND an initial, short skeleton pulse has completed. The shared,
 * slower skeleton pulse continues if loading takes longer; errors end the placeholder with an
 * unobtrusive fallback. When reduced motion is enabled the initial pulse is
 * skipped, while the decode gate remains in place.
 *
 * Recycling a cell for a different URI masks the previous image synchronously,
 * before React's effects run. Callers handling sensitive media must keep their
 * existing access/protection gates and pass cachePolicy="memory". This component
 * keeps the current URI only in memory for race detection; it never persists or
 * logs it, changes the caller's cache policy, or downloads ahead of the caller.
 */
export function LoadingImage({
  uri,
  style,
  onLoad,
  onError,
  onDisplay,
  onReady,
  placeholderMs = 180,
  ...props
}: Omit<ImageProps, "source" | "style"> & {
  uri: string;
  style?: StyleProp<ImageStyle>;
  /** Called after decode and the initial pulse, when the placeholder is gone. */
  onReady?: () => void;
  /** Duration of the first complete pulse; reduced-motion users skip motion. */
  placeholderMs?: number;
}) {
  const [settled, setSettled] = useState<{ generation: number; state: "ready" | "error" } | null>(null);
  const [completedPulse, setCompletedPulse] = useState(-1);
  const current = useRef(uri);
  const generation = useRef(0);
  const mounted = useRef(true);
  if (current.current !== uri) {
    current.current = uri;
    generation.current += 1;
  }

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const finishPulse = useCallback((completedGeneration: number) => {
    if (mounted.current && generation.current === completedGeneration) setCompletedPulse(completedGeneration);
  }, []);

  const imageGeneration = generation.current;
  const result = settled?.generation === imageGeneration ? settled.state : "loading";
  const status = result === "error" ? "error" : result === "ready" && completedPulse === imageGeneration ? "ready" : "loading";
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  useEffect(() => {
    if (status === "ready" && generation.current === imageGeneration) onReadyRef.current?.();
  }, [imageGeneration, status]);
  const handleLoad: NonNullable<ImageProps["onLoad"]> = (event) => {
    if (!mounted.current || generation.current !== imageGeneration) return;
    onLoad?.(event);
  };
  // onLoad means the fetch succeeded; onDisplay means expo-image has also
  // configured the native drawable. It fires even while this view is masked.
  const handleDisplay: NonNullable<ImageProps["onDisplay"]> = () => {
    if (!mounted.current || generation.current !== imageGeneration) return;
    onDisplay?.();
    setSettled({ generation: imageGeneration, state: "ready" });
  };
  const handleError: NonNullable<ImageProps["onError"]> = (event) => {
    if (!mounted.current || generation.current !== imageGeneration) return;
    onError?.(event);
    setSettled({ generation: imageGeneration, state: "error" });
  };

  return (
    <View style={[style as StyleProp<ViewStyle>, styles.clip]}>
      <Image
        key={`image-${imageGeneration}`}
        {...props}
        source={{ uri }}
        style={[StyleSheet.absoluteFill, { opacity: status === "ready" ? 1 : 0 }]}
        onLoad={handleLoad}
        onDisplay={handleDisplay}
        onError={handleError}
      />
      {status === "loading" ? (
        <ImagePlaceholder key={`placeholder-${imageGeneration}`} generation={imageGeneration} duration={placeholderMs} onComplete={finishPulse} />
      ) : status === "error" ? (
        <View pointerEvents="none" style={styles.fallback} accessibilityLabel="Image unavailable">
          <Ionicons name="image-outline" size={18} color={COLORS.subtle} />
        </View>
      ) : null}
    </View>
  );
}

/** One finite pulse completes before reveal; the shared skeleton then keeps
 * pulsing if the image is still being decoded. Its animation exists only while
 * the placeholder is mounted, never for a loaded list cell. */
export function ImagePlaceholder({ generation, duration, onComplete }: { generation: number; duration: number; onComplete: (generation: number) => void }) {
  const pulse = useSharedValue(1);
  const reduceMotion = useReducedMotion();
  const style = useAnimatedStyle(() => ({ opacity: pulse.value }));
  useEffect(() => {
    if (reduceMotion || duration <= 0) {
      onComplete(generation);
      return;
    }
    const half = Math.max(1, Math.round(duration / 2));
    pulse.value = withSequence(
      withTiming(0.65, { duration: half }),
      withTiming(1, { duration: half }, (finished) => {
        if (finished) runOnJS(onComplete)(generation);
      }),
    );
    return () => cancelAnimation(pulse);
  }, [duration, generation, onComplete, pulse, reduceMotion]);
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, style]}>
      <SkeletonBox height={1} radius={0} style={styles.fill} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: "hidden" },
  fill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, width: "100%", height: "100%" },
  fallback: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(127,127,127,0.10)" },
});
