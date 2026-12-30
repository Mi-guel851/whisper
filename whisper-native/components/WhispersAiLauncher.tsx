import AsyncStorage from "@react-native-async-storage/async-storage";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { PanResponder, StyleSheet, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { vibrate } from "@/lib/haptics";
import { COLORS, GRADIENT_COLORS, useStyles } from "@/lib/theme";

const FAB_SIZE = 48;
const FAB_RIGHT = 16;
const EDGE = 10;
const DRAG_KEY = "whisper-ai-fab-offset";

/** The same draggable launcher on every signed-in native stack screen. */
export function WhispersAiLauncher({
  bottomOffset = 0,
  centered = false,
  onOpen,
}: {
  bottomOffset?: number;
  centered?: boolean;
  onOpen: () => void;
}) {
  const styles = useStyles(makeStyles);
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const dragStart = useRef({ x: 0, y: 0 });
  const dragged = useRef(false);
  const dragStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dragX.value }, { translateY: dragY.value }],
  }));

  // Keep saved offsets visible after a route change or rotation. Never drag
  // below the default seat onto the tab dock / feed compose button.
  const clampOffset = useCallback((x: number, y: number) => {
    const left = centered ? (window.width - FAB_SIZE) / 2 : window.width - FAB_RIGHT - FAB_SIZE;
    const minY = insets.top + EDGE - (window.height - bottomOffset - FAB_SIZE);
    return {
      x: Math.max(EDGE - left, Math.min(window.width - EDGE - FAB_SIZE - left, x)),
      y: Math.max(Math.min(0, minY), Math.min(0, y)),
    };
  }, [bottomOffset, centered, insets.top, window.height, window.width]);

  useEffect(() => {
    let alive = true;
    void AsyncStorage.getItem(DRAG_KEY).then((raw) => {
      if (!alive || !raw) return;
      try {
        const saved = JSON.parse(raw) as { x?: number; y?: number };
        const next = clampOffset(Number(saved.x) || 0, Number(saved.y) || 0);
        dragX.value = next.x;
        dragY.value = next.y;
      } catch {
        /* A corrupt anchor is equivalent to the default corner. */
      }
    }).catch(() => {
      /* Storage failure should not hide the button. */
    });
    return () => { alive = false; };
  }, [clampOffset, dragX, dragY]);

  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dx) > 5 || Math.abs(gesture.dy) > 5,
    onPanResponderGrant: () => {
      dragged.current = false;
      dragStart.current = { x: dragX.value, y: dragY.value };
    },
    onPanResponderMove: (_, gesture) => {
      if (Math.abs(gesture.dx) > 5 || Math.abs(gesture.dy) > 5) dragged.current = true;
      const next = clampOffset(dragStart.current.x + gesture.dx, dragStart.current.y + gesture.dy);
      dragX.value = next.x;
      dragY.value = next.y;
    },
    onPanResponderRelease: () => {
      const next = clampOffset(dragX.value, dragY.value);
      dragX.value = next.x;
      dragY.value = next.y;
      void AsyncStorage.setItem(DRAG_KEY, JSON.stringify(next)).catch(() => {
        /* The launcher still works with a session-only position. */
      });
    },
    onPanResponderTerminate: () => {
      const next = clampOffset(dragX.value, dragY.value);
      dragX.value = next.x;
      dragY.value = next.y;
    },
  }), [clampOffset, dragX, dragY]);

  return (
    <Animated.View
      {...panResponder.panHandlers}
      style={[
        styles.wrap,
        centered ? styles.centered : styles.right,
        { bottom: bottomOffset },
        dragStyle,
      ]}
    >
      <Pressable
        recordOrigin
        onPressIn={() => { dragged.current = false; }}
        onPress={() => {
          if (dragged.current) {
            dragged.current = false;
            return;
          }
          vibrate("tap");
          onOpen();
        }}
        accessibilityRole="button"
        accessibilityLabel="Ask Whispers AI"
      >
        <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.fab}>
          <Ionicons name="sparkles" size={20} color={COLORS.contrast} />
        </LinearGradient>
      </Pressable>
    </Animated.View>
  );
}

const makeStyles = () => StyleSheet.create({
  wrap: { position: "absolute", zIndex: 20 },
  right: { right: FAB_RIGHT },
  centered: { left: 0, right: 0, alignItems: "center" },
  fab: { width: FAB_SIZE, height: FAB_SIZE, borderRadius: FAB_SIZE / 2, alignItems: "center", justifyContent: "center" },
});
