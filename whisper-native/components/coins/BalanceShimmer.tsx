import { useFocusedAnimation } from "@/lib/useFocusedAnimation";
import React, { useCallback, useState } from "react";
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { LinearGradient } from "expo-linear-gradient";

import { useReducedMotion } from "@/components/ui/useReducedMotion";

/**
 * THE SHIMMER ACROSS THE BALANCE.
 *
 * The reference wallets light the headline figure with a slow band travelling
 * over it. The honest native version of that is a wide, soft, low-opacity
 * gradient painted *inside* the hero and moved by a transform — one property on
 * the UI thread, no blur, no per-frame layout, nothing for a scroll to re-pay.
 *
 * WHY IT RIDES THE HERO AND NOT THE TEXT
 * React Native cannot clip a gradient to glyphs the way
 * `background-clip: text` does on web (that is what `app/premium/coins.css`
 * does with `.coins-balance`). The closest RN has is a `MaskedView` around the
 * digits, which composites the whole text twice on the JS thread and costs more
 * than the effect is worth on the screen people scroll. So the band travels the
 * balance row's own box instead, at 12% opacity, where it reads as light on a
 * plate — the same physical impression, without the per-frame cost.
 *
 * MANNERS
 * Reduced motion parks the band mid-card: a figure that never moves looks
 * frozen, and one that strobes next to a user's OS setting looks broken. (The
 * house precedent is `components/ui/EdgeGlow.tsx`, which stops travelling but
 * keeps the light.)
 */
export function BalanceShimmer({
  height = 76,
  style,
}: {
  /** How tall the band of light is. It travels the caller's box, not the screen. */
  height?: number;
  /** Where the caller wants the box — `StyleSheet.absoluteFill` over a figure,
      or nothing at all to sit under it in flow. Merged after `clip`, so the
      caller wins on position and the component keeps owning overflow. */
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const progress = useSharedValue(0);

  const start = useCallback(() => {
    if (reduced || width <= 0) {
      progress.value = 0.34;
      return;
    }
    progress.value = 0;
    progress.value = withDelay(
      700,
      withRepeat(
        withSequence(
          withTiming(1, { duration: 2600, easing: Easing.inOut(Easing.quad) }),
          /* The return leg is invisible (opacity handles that below), so the
             band never snaps back across the number. */
          withTiming(2, { duration: 0 })
        ),
        -1,
        false
      )
    );
  }, [progress, reduced, width]);
  const stop = useCallback(() => { cancelAnimation(progress); progress.value = 0.34; }, [progress]);
  useFocusedAnimation(start, stop, width > 0);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -width + progress.value * width * 2 }],
  }));

  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (next > 0 && next !== width) setWidth(next);
  };

  return (
    <View
      onLayout={onLayout}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.clip, { height }, style]}
    >
      <Animated.View style={[styles.band, animatedStyle, reduced ? { opacity: 0.55 } : null]}>
        <LinearGradient
          colors={["transparent", "rgba(255,255,255,0.13)", "transparent"]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { width: "100%", overflow: "hidden" },
  band: { position: "absolute", top: 0, bottom: 0, width: "62%" },
});
