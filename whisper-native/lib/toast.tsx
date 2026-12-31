import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { MOTION, MOTION_TIMING } from "./motion";
import { useReducedMotion } from "./reducedMotion";
import { displayMessage } from "../../shared/displayErrors";
import { developerModeEnabled } from "./errors";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  withSpring,
  cancelAnimation,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { vibrate } from "./haptics";
import { COLORS, popupShadow } from "./theme";
import { useStyles } from "@/lib/theme";

/**
 * Toasts — one Apple-style short HUD capsule, on both platforms.
 *
 * Web (`components/ToastProvider.tsx`) and native both render a single compact
 * frosted pill that hugs its words: fully rounded, one line, a small tinted
 * glyph, no accent rail, no progress bar, no description paragraph and never a
 * stack of wide cards. A new message replaces the current one in place, so two
 * quick setting toggles cannot leave two long strips covering the screen.
 *
 * Three rules kept from the earlier implementations, because they were right:
 *
 *   - ONE CHANNEL. Every write in the product reports through here.
 *   - THE BUZZ IS PART OF THE MESSAGE. An error you did not look at still has to
 *     reach you; a `subtle` confirmation does not vibrate.
 *   - SHORT LIFE. Subtle confirmations disappear in 1.5s, everything else in
 *     2.6s; no lingering bar counting down.
 */

export type ToastVariant = "info" | "success" | "error" | "warning" | "subtle";
export type ToastPlacement = "top" | "bottom";

type ToastAction = { label: string; onPress: () => void };

type Toast = {
  id: number;
  message: string;
  /** Kept for screen readers; never expands the capsule into a paragraph. */
  description?: string;
  action?: ToastAction;
  variant: ToastVariant;
  placement: ToastPlacement;
  duration: number;
};

type ToastOptions = {
  variant?: ToastVariant;
  duration?: number;
  description?: string;
  action?: ToastAction;
  placement?: ToastPlacement;
};

type ToastContextValue = {
  showToast: (message: string, options?: ToastOptions) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

/** The web's `max-w-[22rem]`, in points. A capsule, never a screen-width strip. */
const MAX_PILL_WIDTH = 352;
/** One capsule at a time, matching the web's MAX_VISIBLE. */
const MAX_VISIBLE = 1;
const SUBTLE_DURATION = 1500;
const DEFAULT_DURATION = 2600;

const VISUALS: Record<ToastVariant, { icon: keyof typeof Ionicons.glyphMap; accent: string }> = {
  info: { icon: "information-circle-outline", accent: COLORS.cyan },
  success: { icon: "checkmark-circle-outline", accent: COLORS.success },
  error: { icon: "alert-circle-outline", accent: COLORS.danger },
  warning: { icon: "warning-outline", accent: COLORS.warning },
  subtle: { icon: "checkmark-circle-outline", accent: COLORS.success },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const showToast = useCallback<ToastContextValue["showToast"]>(
    (message, options) => {
      const debug = developerModeEnabled();
      const variant = options?.variant ?? "info";
      const duration =
        options?.duration ?? (variant === "subtle" ? SUBTLE_DURATION : DEFAULT_DURATION);

      counter.current += 1;
      const id = counter.current;
      const next: Toast = {
        id,
        message: displayMessage(message, debug),
        description: options?.description ? displayMessage(options.description, debug) : undefined,
        action: options?.action,
        variant,
        placement: options?.placement ?? "bottom",
        duration,
      };

      for (const timer of timers.current.values()) clearTimeout(timer);
      timers.current.clear();
      setToasts([next]);

      if (duration > 0) {
        timers.current.set(
          id,
          setTimeout(() => dismiss(id), duration),
        );
      }

      if (variant === "error" || variant === "warning") vibrate("warning");
      else if (variant === "success") vibrate("success");
    },
    [dismiss],
  );

  useEffect(
    () => () => {
      for (const timer of timers.current.values()) clearTimeout(timer);
      timers.current.clear();
    },
    [],
  );

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {(
        <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
          <ToastStack toasts={toasts} onDismiss={dismiss} />
        </View>
      )}
    </ToastContext.Provider>
  );
}

function ToastStack({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  const [retained, setRetained] = useState(toasts);
  useLayoutEffect(() => { setRetained(current => [...toasts, ...current.filter(old => !toasts.some(next => next.id === old.id))].slice(0, MAX_VISIBLE)); }, [toasts]);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const pillWidth = Math.min(Math.max(0, width - 32), MAX_PILL_WIDTH);
  const top = retained.filter((toast) => toast.placement === "top");
  const bottom = retained.filter((toast) => toast.placement !== "top");
  const render = (list: Toast[]) => list.map((toast) => (
    <ToastCard
      key={toast.id}
      toast={toast}
      visible={toasts.some(current => current.id === toast.id)}
      onExit={() => setRetained(current => current.filter(item => item.id !== toast.id))}
      width={pillWidth}
      onDismiss={onDismiss}
    />
  ));

  return (
    <>
      <View pointerEvents="box-none" style={[styles.stack, { top: insets.top + 8 }]} accessibilityLiveRegion="polite">
        {render(top)}
      </View>
      <View pointerEvents="box-none" style={[styles.stack, { bottom: insets.bottom + 20 }]} accessibilityLiveRegion="polite">
        {render(bottom)}
      </View>
    </>
  );
}

function ToastCard({
  toast,
  width,
  onDismiss,
  visible,
  onExit,
}: {
  visible: boolean;
  onExit: () => void;
  toast: Toast;
  width: number;
  onDismiss: (id: number) => void;
}) {
  const styles = useStyles(makeStyles);
  const progress = useSharedValue(0);
  const drag = useSharedValue(0), dismissing = useSharedValue(false);
  const reduced = useReducedMotion();
  const dismissed = useRef(false);
  const exit = useRef(onExit); exit.current = onExit;
  const complete = useCallback(() => exit.current(), []);
  const close = useCallback(() => {
    if (dismissed.current) return;
    dismissed.current = true;
    onDismiss(toast.id);
  }, [onDismiss, toast.id]);
  useEffect(() => {
    const done = (finished?: boolean) => { "worklet"; if (finished && !visible) runOnJS(complete)(); };
    progress.value = reduced ? withTiming(visible ? 1 : 0, MOTION_TIMING.fast, done) : withSpring(visible ? 1 : 0, visible ? MOTION.spatial.default : MOTION.spatial.fast, done);
    return () => cancelAnimation(progress);
  }, [visible, reduced, progress, complete]);
  useEffect(() => () => { cancelAnimation(drag); }, [drag]);
  const swipe = Gesture.Pan().activeOffsetY([-8, 8]).onUpdate(event => { drag.value = Math.min(16, event.translationY); }).onEnd(event => {
    if (event.translationY < -40 || event.velocityY < -600) { dismissing.value = true; runOnJS(close)(); }
    else drag.value = withSpring(0, MOTION.spatial.fast);
  }).onFinalize(() => { if (!dismissing.value) drag.value = withSpring(0, MOTION.spatial.fast); });
  const enter = useAnimatedStyle(() => {
    const from = toast.placement === "top" ? -32 : 32;
    return {
      opacity: Math.max(0, Math.min(1, progress.value)),
      transform: reduced ? [] : [{ translateY: from * (1 - progress.value) + drag.value }],
    };
  });

  const visual = VISUALS[toast.variant];

  return (
    <GestureDetector gesture={swipe}><Animated.View pointerEvents={visible ? "auto" : "none"} accessibilityElementsHidden={!visible} importantForAccessibility={visible ? "auto" : "no-hide-descendants"} style={enter}>
      <Pressable
        accessibilityRole={toast.variant === "error" ? "alert" : "text"}
        accessibilityLabel={toast.message}
        accessibilityHint={toast.description}
        onPress={close}
        style={({ pressed }) => pressed && styles.pressed}
      >
        <View style={[styles.pill, { maxWidth: width }, popupShadow()]}>
          <Ionicons name={visual.icon} size={15} color={visual.accent} />
          <Text style={styles.message} numberOfLines={1}>
            {toast.message}
          </Text>
          {toast.action ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={toast.action.label}
              onPress={() => {
                toast.action?.onPress();
                close();
              }}
              hitSlop={8}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}
            >
              <Text style={[styles.actionLabel, { color: visual.accent }]} numberOfLines={1}>
                {toast.action.label}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </Pressable>
    </Animated.View></GestureDetector>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used inside <ToastProvider>");
  return context;
}

const styles = StyleSheet.create({
  stack: {
    position: "absolute",
    left: 16,
    right: 16,
    alignItems: "center",
    gap: 6,
    zIndex: 999,
  },
});

const makeStyles = () => {
  return StyleSheet.create({
    /* Apple HUD capsule: hugs its one-line message, capped at the web's 22rem,
       with a frosted neutral material rather than a tinted alert card. */
    pill: {
      alignSelf: "center",
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      maxWidth: "100%",
      minHeight: 38,
      borderRadius: 999,
      paddingVertical: 8,
      paddingHorizontal: 14,
      /* Fully opaque in both themes: a frosted alpha pill let content read
         through it (worst over photos). Elevated solid + hairline + shadow. */
      backgroundColor: COLORS.elevated,
      borderWidth: 1,
      borderColor: COLORS.borderStrong,
    },
    message: {
      flexShrink: 1,
      color: COLORS.text,
      fontSize: 13,
      fontWeight: "700",
      letterSpacing: -0.15,
      lineHeight: 18,
    },
    action: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999 },
    actionLabel: { fontSize: 12, fontWeight: "800" },
    pressed: { opacity: 0.86 },
  });
};
