import { forwardRef } from "react";
import {
  Platform,
  Pressable,
  type PressableProps,
  type PressableStateCallbackType,
  type StyleProp,
  type View,
  type ViewStyle,
} from "react-native";

/**
 * Lean pressable for dense rows and feed cards (phase 4).
 *
 * SpringPressable carries Reanimated shared values, an animated style
 * and three effects per instance; a feed card mounts ~9 of them, so a
 * recycled window keeps dozens of animation graphs alive for controls
 * whose whole job is "dim while touched". This is RN's own Pressable
 * with the pressed feedback resolved in the style function — same host,
 * same hit target, same android ripple defaults, same accessibility
 * props and event order (stopPropagation included), no animation
 * graph. Haptics stay at the call sites, exactly as with
 * SpringPressable. Hero controls that earn the spring keep it.
 */
export type LeanPressableProps = Omit<PressableProps, "style"> & {
  style?: PressableProps["style"];
  /** Pressed scale, matching SpringPressable's pressScale vocabulary. */
  pressScale?: number;
  /** Accepted for drop-in compatibility; the lean host has no spring. */
  springEnabled?: boolean;
  springLike?: boolean;
  recordOrigin?: boolean;
};

const PRESSED_OPACITY = 0.72;

export const LeanPressable = forwardRef<View, LeanPressableProps>(function LeanPressable(
  { style, pressScale = 0.97, springEnabled: _springEnabled, springLike: _springLike, recordOrigin: _recordOrigin, disabled, ...props },
  ref
) {
  return (
    <Pressable
      {...props}
      ref={ref}
      disabled={disabled}
      android_ripple={disabled ? undefined : props.android_ripple ?? (Platform.OS === "android" ? { color: "rgba(255,255,255,0.14)", foreground: true, borderless: false } : undefined)}
      style={(state: PressableStateCallbackType): StyleProp<ViewStyle> => [
        typeof style === "function" ? style(state) : style,
        state.pressed && !disabled
          ? { ...(Platform.OS === "android" ? null : { opacity: PRESSED_OPACITY }), transform: [{ scale: pressScale }] }
          : null,
      ]}
    />
  );
});
