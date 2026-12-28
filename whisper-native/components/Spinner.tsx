import { useFocusedAnimation } from "@/lib/useFocusedAnimation";
import React, { useCallback } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Stop } from "react-native-svg";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { BrandMark } from "@/components/Logo";
import { NotificationGhost } from "@/components/NotificationGhost";
import { COLORS, GRADIENT_COLORS } from "@/lib/theme";

/**
 * Whisper's loading indicator — the one spinner the whole native app uses.
 *
 * A single arc orbits the ghost mark: the ring turns, the ghost stays still.
 * It is a drop-in for React Native's `ActivityIndicator` (same `size` and
 * `color` props) so every button, list footer, upload badge and full-screen
 * loader shares the same mark instead of the platform's plain grey circle.
 *
 * - `size`: "small" (20) | "large" (36) | any number.
 * - `color`: solid ring + a flat glyph in that ink. Omit for the brand gradient
 *   ring around the full-colour brand mark (the full-screen "Opening chat…" look).
 *
 * THE CENTRE IS THE BRAND MARK, NOT THE GHOST BITMAP (2026-12-28): the loader now
 * shows `assets/brand-mark.png` — the same mark as the auth screens and the public
 * feed — so "Whisper is loading" and "this is Whisper" are the same picture.
 * Coloured contexts (a button's own spinner, a 12–18px glyph) keep a crisp flat
 * silhouette instead, because a two-colour gradient inside a 14px ring is mush;
 * that glyph is the vector `NotificationGhost`, tinted, not the old bitmap.
 */
function SpinnerImpl({
  size = "small",
  color,
  style,
}: {
  size?: "small" | "large" | number;
  color?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const px = size === "small" ? 20 : size === "large" ? 36 : size;
  const stroke = Math.max(1.5, Math.round(px * 0.09 * 2) / 2);
  const r = (px - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const arc = circumference * 0.72;
  const ghost = Math.round(px * 0.52);
  const rotation = useSharedValue(0);
  const gradientId = React.useMemo(() => `spin-${Math.random().toString(36).slice(2, 8)}`, []);

  const start = useCallback(() => {
    rotation.value = 0;
    rotation.value = withRepeat(withTiming(360, { duration: 1000, easing: Easing.linear }), -1, false);
  }, [rotation]);
  const stop = useCallback(() => { cancelAnimation(rotation); rotation.value = 0; }, [rotation]);
  useFocusedAnimation(start, stop);

  const ringStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${rotation.value}deg` }] }));

  return (
    <View style={[{ width: px, height: px }, styles.wrap, style]} accessibilityRole="progressbar" accessibilityLabel="Loading">
      <Animated.View style={[StyleSheet.absoluteFill, ringStyle]}>
        <Svg width={px} height={px} viewBox={`0 0 ${px} ${px}`}>
          <Defs>
            <LinearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
              {(color ? [color, color] : GRADIENT_COLORS).map((c, i, all) => (
                <Stop key={`${c}-${i}`} offset={i / Math.max(1, all.length - 1)} stopColor={c} />
              ))}
            </LinearGradient>
          </Defs>
          {/* faint full track so the arc reads as a ring, not a floating comma */}
          <Circle cx={px / 2} cy={px / 2} r={r} stroke={color ?? COLORS.text} strokeOpacity={0.14} strokeWidth={stroke} fill="none" />
          <Circle
            cx={px / 2}
            cy={px / 2}
            r={r}
            stroke={`url(#${gradientId})`}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${arc} ${circumference - arc}`}
            fill="none"
          />
        </Svg>
      </Animated.View>
      {color ? <NotificationGhost size={ghost} color={color} /> : <BrandMark size={ghost} />}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: "center", justifyContent: "center" },
});

/* MEMOIZED: this component renders on many screens, so a parent state
   tick must not repaint it when its props are unchanged. */
export const Spinner = React.memo(SpinnerImpl);
