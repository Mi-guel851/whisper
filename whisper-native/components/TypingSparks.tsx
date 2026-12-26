import { memo, useCallback, useEffect, useRef, useState } from "react";
import { AppState, Animated, StyleSheet, View } from "react-native";

import { subscribeTypingSparks, type TypingSparkEvent } from "@/lib/typingSparks";
import { useReducedMotion } from "react-native-reanimated";
import { COLORS } from "@/lib/theme";

const MAX_ACTIVE = 18;

let nextSparkId = 0;

type Spark = TypingSparkEvent & { id: number; dx: number; dy: number; size: number; duration: number };

/**
 * One unclipped, full-window layer for the app-wide typing sparks. It mirrors
 * the web implementation's three tiny cubes: they pop at the caret, fan upward,
 * tumble away and fade. Password fields never emit, so this remains feedback
 * rather than a character-count leak.
 */
export default function TypingSparks() {
  const layerRef = useRef<View | null>(null);
  /* The layer is absoluteFill on the root window: its origin and size do not
     change on every keystroke. Measuring it once at mount (and again on layout
     changes) removes one async native bridge round-trip from every typing
     burst while keeping the exact caret-relative coordinates the native caret
     bridge publishes. */
  const bounds = useRef({ originX: 0, originY: 0, width: 0, height: 0 });
  const measureLayer = useCallback(() => {
    layerRef.current?.measureInWindow((originX, originY, width, height) => {
      bounds.current = { originX, originY, width, height };
    });
  }, []);
  const onLayout = useCallback(() => { measureLayer(); }, [measureLayer]);

  const reduced = useReducedMotion();
  const [sparks, setSparks] = useState<Spark[]>([]);
  const removeSpark = useCallback((id: number) => setSparks(current => current.filter(item => item.id !== id)), []);

  useEffect(() => {
    measureLayer();
  }, [measureLayer]);

  useEffect(() => {
    if (reduced) return;
    let last = 0;
    let alive = true;
    const unsubscribe = subscribeTypingSparks((event) => {
      if (AppState.currentState !== "active") return;
      const now = Date.now();
      if (now - last < 45) return;
      last = now;

      if (!alive || AppState.currentState !== "active") return;
      const { originX, originY, width, height } = bounds.current;
      const x = event.x - originX, y = event.y - originY;
      if (width <= 0 || height <= 0 || x < 0 || x > width || y < 0 || y > height) return;
      const batch: Spark[] = [0, 1, 2].map((index) => {
        const angle = -Math.PI / 2 + (index - 1) * 0.34;
        const distance = 22 + index * 7;
        return {
          ...event,
          x, y,
          id: ++nextSparkId,
          dx: Math.cos(angle) * distance,
          dy: Math.sin(angle) * distance + distance * 0.3,
          size: 4 + index,
          duration: 500 + index * 55,
          color: event.color ?? COLORS.cyan,
        };
      });

      setSparks((current) => [...current, ...batch].slice(-MAX_ACTIVE));
    });
    return () => { alive = false; unsubscribe(); };
  }, [reduced]);

  return (
    <View ref={layerRef} onLayout={onLayout} collapsable={false} pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden>
      {sparks.map((spark) => (
        <SparkParticle key={spark.id} spark={spark} onDone={removeSpark} />
      ))}
    </View>
  );
}

const SparkParticle = memo(function SparkParticle({ spark, onDone }: { spark: Spark; onDone: (id: number) => void }) {
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: spark.duration,
      useNativeDriver: true,
    });
    animation.start(({ finished }) => { if (finished) onDone(spark.id); });
    return () => animation.stop();
    // The parent adds/removes particles while this animation is running. The
    // particle's id and duration are stable; restarting on the parent's render
    // would make every burst hover forever.
  }, [progress, spark, onDone]);

  const translateX = progress.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, spark.dx * 0.52, spark.dx] });
  const translateY = progress.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, spark.dy * 0.62, spark.dy] });
  const scale = progress.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0.35, 1.1, 0.2] });
  const opacity = progress.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 0.9, 0] });
  const rotate = progress.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "260deg"] });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.particle,
        {
          left: spark.x,
          top: spark.y,
          width: spark.size,
          height: spark.size,
          backgroundColor: spark.color,
          opacity,
          transform: [{ translateX }, { translateY }, { rotate }, { scale }],
        },
      ]}
    />
  );
});

const styles = StyleSheet.create({
  particle: {
    position: "absolute",
    borderRadius: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.78)",
  },
});
