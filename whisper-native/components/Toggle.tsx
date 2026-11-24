import { cancelAnimation } from "react-native-reanimated";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { vibrate } from "@/lib/haptics";
import { COLORS, FILLS, GRADIENT_COLORS, useStyles } from "@/lib/theme";

/**
 * The switch.
 *
 * The settings screen has six of these and the create screen has one, so it is
 * worth a component rather than a styling decision per screen. When on, the
 * track is the brand gradient — the same material as the primary button — and
 * the knob slides with the platform's own easing curve rather than a spring,
 * because a spring on a switch reads as a bounce that was not asked for.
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
  const progress = useSharedValue(value ? 1 : 0);

  useEffect(() => {
    progress.value = withTiming(value ? 1 : 0, { duration: 180, easing: Easing.inOut(Easing.cubic) });
  
return () => { cancelAnimation(progress); };
}, [value, progress]);

  const trackStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      progress.value,
      [0, 1],
      [FILLS[2], COLORS.cyanSoft]
    ),
  }));

  const knobStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.value * 18 }],
  }));

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => {
        vibrate("select");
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
