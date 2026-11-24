import React from "react";
import { Text, type PressableProps, type StyleProp, type TextProps, type ViewStyle } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, { Easing, interpolateColor, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { EASE_OUT_QUINT, PRESS_MS } from "./drawerTokens";

/**
 * Text at the drawer's fixed sizes. The layout is a pixel port of the web
 * drawer, whose type does not follow the OS text size; scaling it would
 * rewrap the question and push the rows off the grid the site uses.
 */
export function DrawerText(props: TextProps) {
  return <Text allowFontScaling={false} maxFontSizeMultiplier={1} {...props} />;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** `transition: … var(--dur-fast) var(--ease-out-quint)`. */
const PRESS_TIMING = { duration: PRESS_MS, easing: Easing.bezier(...EASE_OUT_QUINT) };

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
 * A pressable that plays the web drawer's `:active` states — a scale, a
 * background tint, or both — over the same 170ms ease-out-quint transition,
 * in and out. No ripple and no opacity flash: the site has neither.
 */
export function PressFeedback({
  style,
  children,
  pressedScale,
  pressedBackground,
  background,
  onPressIn,
  onPressOut,
  ...pressable
}: PressFeedbackProps) {
  const pressed = useSharedValue(0);
  const resting = background ?? (pressedBackground ? transparentOf(pressedBackground) : undefined);

  const animated = useAnimatedStyle(() => {
    const next: ViewStyle = {};
    if (pressedScale !== undefined && pressedScale !== 1) {
      next.transform = [{ scale: 1 + (pressedScale - 1) * pressed.value }];
    }
    if (pressedBackground && resting) {
      next.backgroundColor = interpolateColor(pressed.value, [0, 1], [resting, pressedBackground]);
    }
    return next;
  }, [pressedScale, pressedBackground, resting]);

  return (
    <AnimatedPressable
      {...pressable}
      onPressIn={(event) => {
        pressed.value = withTiming(1, PRESS_TIMING);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        pressed.value = withTiming(0, PRESS_TIMING);
        onPressOut?.(event);
      }}
      style={[style, animated]}
    >
      {children}
    </AnimatedPressable>
  );
}
