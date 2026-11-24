import { cancelAnimation } from "react-native-reanimated";
import React, { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSequence, withTiming } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { useStyles } from "@/lib/theme";

import { useBoxSize } from "./cssPaint";
import { drawerTokens } from "./drawerTokens";

/** `--radius-lg`. */
export const HIGHLIGHT_RADIUS = 16;

/** How long the mark stays: the web clears it after the 2.6s animation. */
export const HIGHLIGHT_MS = 2600;

/** `box-shadow: inset 3px 0 0` — the bar's width. */
const BAR = 3;

/** `--ease-soft`, applied per keyframe interval as CSS does. */
const EASE_SOFT = Easing.bezier(0.65, 0, 0.35, 1);

/**
 * What `box-shadow: inset 3px 0 0` paints on a rounded box: the box less the
 * same box moved 3px right — a band down the left edge that follows the
 * corners and tapers to nothing where the moved box's corner meets the edge.
 */
function insetBarPath(height: number, radius: number): string {
  const r = Math.min(radius, height / 2);
  const end = BAR + r;
  return (
    `M${end} 0H${r}A${r} ${r} 0 0 0 0 ${r}V${height - r}A${r} ${r} 0 0 0 ${r} ${height}H${end}` +
    `A${r} ${r} 0 0 1 ${BAR} ${height - r}V${r}A${r} ${r} 0 0 1 ${end} 0Z`
  );
}

/**
 * `.feed-post.is-highlighted` from the web: the mark a post gets when the feed
 * puts you on it — Whisper of the day and Surprise me in the drawer. A 3px
 * inset bar of the accent purple down the left edge, and a purple wash that
 * settles from 20% to 14% and then fades out (`feedHighlight`, 2.6s,
 * `--ease-soft`), inside a `--radius-lg` rounding.
 *
 * Under reduced motion the wash is skipped and the bar alone marks the post,
 * as on the web, whose global reduced-motion rule ends every animation at once.
 */
export function PostHighlight() {
  const styles = useStyles(makeStyles);
  const t = drawerTokens();
  const reducedMotion = useReducedMotion();
  const [size, onLayout] = useBoxSize();

  const wash = useSharedValue(reducedMotion ? 0 : 0.2);
  useEffect(() => {
    if (reducedMotion) {
      wash.value = 0;
      return;
    }
    wash.value = 0.2;
    wash.value = withSequence(
      withTiming(0.14, { duration: HIGHLIGHT_MS * 0.7, easing: EASE_SOFT }),
      withTiming(0, { duration: HIGHLIGHT_MS * 0.3, easing: EASE_SOFT }),
    );
  
return () => { cancelAnimation(wash); };
}, [reducedMotion, wash]);
  const washStyle = useAnimatedStyle(() => ({ opacity: wash.value }));

  return (
    <View pointerEvents="none" style={styles.frame} onLayout={onLayout}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: t.purple }, washStyle]} />
      {size ? (
        <Svg width={BAR + HIGHLIGHT_RADIUS} height={size.height} style={styles.bar}>
          <Path d={insetBarPath(size.height, HIGHLIGHT_RADIUS)} fill={t.purple} />
        </Svg>
      ) : null}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    frame: { ...StyleSheet.absoluteFill, borderRadius: HIGHLIGHT_RADIUS, overflow: "hidden" },
    bar: { position: "absolute", left: 0, top: 0 },
  });
