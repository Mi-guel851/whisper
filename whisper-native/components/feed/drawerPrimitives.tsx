import React, { forwardRef } from "react";
import { Text, type PressableProps, type StyleProp, type TextProps, type View, type ViewStyle } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";

import { MOTION, MOTION_TIMING } from "@/lib/motion";
import { getReducedMotion } from "@/lib/reducedMotion";

/**
 * Text at the drawer's fixed sizes. The layout is a pixel port of the web
 * drawer, whose type does not follow the OS text size; scaling it would
 * rewrap the question and push the rows off the grid the site uses.
 */
export function DrawerText(props: TextProps) {
  return <Text allowFontScaling={false} maxFontSizeMultiplier={1} {...props} />;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** The same colour at zero alpha, so a fade to it never passes through grey. */
function transparentOf(color: string): string {
  const rgb = color.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (rgb) return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, 0)`;
  const hex = color.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i);
  if (hex) return `rgba(${parseInt(hex[1], 16)}, ${parseInt(hex[2], 16)}, ${parseInt(hex[3], 16)}, 0)`;
  return "rgba(0, 0, 0, 0)";
}

type PressFeedbackProps = Omit<PressableProps, "style" | "children"> & {
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
  /** `:active { transform: scale(n) }`. */
  pressedScale?: number;
  /** `:active { background }`. */
  pressedBackground?: string;
  /** The resting background the pressed one fades from (default: transparent). */
  background?: string;
};

/**
 * A pressable that plays the drawer's `:active` states — a scale, a
 * background tint, or both. Scale is spatial (fast spatial spring);
 * tint is an effect (effects timing, never overshoots its colour).
 * Reduced motion collapses the scale to the reduced fade timing.
 */
export const PressFeedback = forwardRef<View, PressFeedbackProps>(function PressFeedback({
  style,
  children,
  pressedScale,
  pressedBackground,
  background,
  onPressIn,
  onPressOut,
  ...pressable
}, ref) {
  const scaleProgress = useSharedValue(0);
  const tintProgress = useSharedValue(0);
  const resting = background ?? (pressedBackground ? transparentOf(pressedBackground) : undefined);

  const animated = useAnimatedStyle(() => {
    const next: ViewStyle = {};
    if (pressedScale !== undefined && pressedScale !== 1) {
      next.transform = [{ scale: 1 + (pressedScale - 1) * scaleProgress.value }];
    }
    if (pressedBackground && resting) {
      next.backgroundColor = interpolateColor(tintProgress.value, [0, 1], [resting, pressedBackground]);
    }
    return next;
  }, [pressedScale, pressedBackground, resting]);

  return (
    <AnimatedPressable
      ref={ref}
      {...pressable}
      onPressIn={(event) => {
        scaleProgress.value = getReducedMotion() ? withTiming(1, MOTION_TIMING.reduced) : withSpring(1, MOTION.spatial.fast);
        tintProgress.value = withTiming(1, MOTION_TIMING.fast);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        scaleProgress.value = getReducedMotion() ? withTiming(0, MOTION_TIMING.reduced) : withSpring(0, MOTION.spatial.fast);
        tintProgress.value = withTiming(0, MOTION_TIMING.fast);
        onPressOut?.(event);
      }}
      style={[style, animated]}
    >
      {children}
    </AnimatedPressable>
  );
});
