import { useEffect, useRef } from "react";
import { Animated, Easing, type StyleProp, type ViewStyle } from "react-native";

import { useReducedMotion } from "./useReducedMotion";

/**
 * CARD ENTRANCE — the fade-up an auth card wears when its screen opens.
 *
 * Deliberately core `Animated`, NOT a Reanimated layout animation
 * (`entering={FadeInDown}`): layout animations run through Reanimated's
 * native LayoutAnimations proxy, and that proxy is the one subsystem the
 * launch flow never touches before the Start tap — the first `entering=`
 * in a signed-out session mounts on the signup card, exactly where a
 * device-reported hard crash ("Whisper has stopped") lands. A core
 * Animated opacity/translate pair with `useNativeDriver` paints the same
 * 420 ms settle on the UI thread without any native proxy in the loop.
 *
 * Reduced motion skips straight to the settled frame — the card is
 * simply there, matching every other frozen motion in the kit.
 */
export function EnterFade({
  children,
  style,
  delay = 0,
  duration = 420,
  from = 14,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  delay?: number;
  duration?: number;
  /** Points the card rises from while fading in. */
  from?: number;
}) {
  const reduced = useReducedMotion();
  const enter = useRef(new Animated.Value(reduced ? 1 : 0)).current;

  useEffect(() => {
    if (reduced) {
      enter.setValue(1);
      return undefined;
    }
    const animation = Animated.timing(enter, {
      toValue: 1,
      duration,
      delay,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [delay, duration, enter, reduced]);

  const opacity = enter;
  const translateY = enter.interpolate({ inputRange: [0, 1], outputRange: [from, 0] });

  return (
    <Animated.View style={[{ opacity, transform: [{ translateY }] }, style]}>
      {children}
    </Animated.View>
  );
}
