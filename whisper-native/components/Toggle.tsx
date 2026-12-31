import { cancelAnimation } from "react-native-reanimated";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { hapticToggle } from "@/lib/haptics";
import { MOTION, MOTION_TIMING } from "@/lib/motion";
import { useReducedMotion } from "@/lib/reducedMotion";
import { COLORS, FILLS, GRADIENT_COLORS, useStyles } from "@/lib/theme";

/**
 * The switch.
 *
 * The settings screen has six of these and the create screen has one, so it is
 * worth a component rather than a styling decision per screen. When on, the
 * track is the brand gradient — the same material as the primary button.
 * The knob is spatial motion, so it rides the scheme's fast spatial spring;
 * the track colour is an effect, so it crossfades on effects timing and can
 * never overshoot its target colour. Reduced motion fades both.
 */
export function Toggle({
  value,
  onChange,
  disabled = false,
}: {
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const reduced = useReducedMotion();
  const knob = useSharedValue(value ? 1 : 0);
  const track = useSharedValue(value ? 1 : 0);

  useEffect(() => {
    knob.value = reduced
      ? withTiming(value ? 1 : 0, MOTION_TIMING.reduced)
      : withSpring(value ? 1 : 0, MOTION.spatial.fast);
    track.value = withTiming(value ? 1 : 0, MOTION_TIMING.default);
    return () => { cancelAnimation(knob); cancelAnimation(track); };
  }, [value, reduced, knob, track]);

  const trackStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      track.value,
      [0, 1],
      [FILLS[2], COLORS.cyanSoft]
    ),
  }));

  const knobStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: knob.value * 18 }],
  }));

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => {
        hapticToggle(!value);
        onChange(!value);
      }}
      style={disabled && styles.disabled}
    >
      <Animated.View style={[styles.track, trackStyle]}>
        <Animated.View style={[styles.gradient, { opacity: value ? 1 : 0 }]}>
          <LinearGradient
            colors={GRADIENT_COLORS}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>

        <Animated.View style={[styles.knob, knobStyle]}>
          <View style={[styles.knobInner, { backgroundColor: value ? COLORS.contrast : "#FFFFFF" }]} />
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

const makeStyles = () => StyleSheet.create({
  track: {
    width: 46,
    height: 28,
    borderRadius: 14,
    padding: 3,
    justifyContent: "center",
    overflow: "hidden",
  },
  gradient: { ...StyleSheet.absoluteFill },
  knob: { width: 22, height: 22, borderRadius: 11 },
  knobInner: {
    flex: 1,
    borderRadius: 11,
    backgroundColor: COLORS.text,
  },
  disabled: { opacity: 0.5 },
});
