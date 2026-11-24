import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { SPRINGS } from "./springs";
import { useReducedMotion } from "./reducedMotion";
import { displayMessage } from "../../shared/displayErrors";
import { developerModeEnabled } from "./errors";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Animated as RNAnimated, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  withSpring,
  cancelAnimation,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { vibrate } from "./haptics";
import { COLORS, GLASS, popupShadow } from "./theme";
import { useStyles } from "@/lib/theme";

/**
 * Toasts — the native port of the web's notification card.
 *
 * The web has one toast surface (`components/ToastProvider.tsx`): a compact
 * glass card, capped at 26rem, anchored bottom-centre, carrying a 3px accent
 * rail on the leading edge, an 18px glyph, an optional second line, an optional
 * action and a linear auto-dismiss bar. It reads as a piece of the product.
 *
 * Native had a full-bleed pill instead: one line, wide, every variant the same
 * shape. A failed page therefore looked like a system alert sitting on top of
 * the app rather than Whisper telling you something — and on a modern phone the
 * strip ran edge to edge under the status bar. This file is the same card as the
 * web's, in the same order, with the same tokens, so a message looks identical
 * wherever it is read.
 *
 * Three rules kept from the old implementation, because they were right:
 *
 *   - ONE CHANNEL. Every write in the product reports through here.
 *   - THE BUZZ IS PART OF THE MESSAGE. An error you did not look at still has to
 *     reach you; a link copied does not, so `subtle` never vibrates.
 *   - NO STACKING ABOVE THREE. A queue that grows is a queue that covers the
 *     composer, and the fourth message is never more important than the screen.
 *
 * The subtle variant stays a small pill: it confirms something the user just
 * did (a copy, a tap) and a card would be more interruption than the event.
 */

export type ToastVariant = "info" | "success" | "error" | "warning" | "subtle";

type ToastAction = { label: string; onPress: () => void };

type Toast = {
  id: number;
  message: string;
  /** The second line — what happened, or what to try next. */
  description?: string;
  /** One-tap remedy ("Retry"), shown at the card's trailing edge. */
  action?: ToastAction;
  variant: ToastVariant;
  duration: number;
};

type ToastOptions = {
  variant?: ToastVariant;
  duration?: number;
  description?: string;
  action?: ToastAction;
};

type ToastContextValue = {
  showToast: (message: string, options?: ToastOptions) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

/** The web's `max-w-[26rem]`, in points. A card, not a strip. */
const MAX_CARD_WIDTH = 416;
/** The web's `MAX_VISIBLE`. */
const MAX_VISIBLE = 3;
const SUBTLE_DURATION = 1500;

const VISUALS: Record<ToastVariant, { icon: keyof typeof Ionicons.glyphMap; accent: string }> = {
  info: { icon: "information-circle-outline", accent: COLORS.cyan },
  success: { icon: "checkmark-circle-outline", accent: COLORS.success },
  error: { icon: "alert-circle-outline", accent: COLORS.danger },
  warning: { icon: "warning-outline", accent: COLORS.warning },
  subtle: { icon: "checkmark-circle-outline", accent: COLORS.cyan },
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
        options?.duration ?? (variant === "subtle" ? SUBTLE_DURATION : 4000);

      counter.current += 1;
      const id = counter.current;
      const next: Toast = {
        id,
        message: displayMessage(message, debug),
        description: options?.description ? displayMessage(options.description, debug) : undefined,
        action: options?.action,
        variant,
        duration,
      };

      setToasts((current) => [...current, next].slice(-MAX_VISIBLE));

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
  const cardWidth = Math.min(Math.max(0, width - 32), MAX_CARD_WIDTH);

  return (
    <View
      pointerEvents="box-none"
      style={[styles.stack, { top: insets.top + 12 }]}
      accessibilityLiveRegion="polite"
    >
      {retained.map((toast) => (
        <ToastCard key={toast.id} toast={toast} visible={toasts.some(current => current.id === toast.id)} onExit={() => setRetained(current => current.filter(item => item.id !== toast.id))} width={cardWidth} onDismiss={onDismiss} />
      ))}
    </View>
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
  const bar = useSharedValue(1), drag = useSharedValue(0), dismissing = useSharedValue(false);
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
    progress.value = reduced ? withTiming(visible ? 1 : 0, { duration: 120 }, done) : withSpring(visible ? 1 : 0, SPRINGS.sheet, done);
    return () => cancelAnimation(progress);
  }, [visible, reduced, progress, complete]);
  useEffect(() => {
    if (toast.duration > 0) bar.value = withTiming(0, { duration: toast.duration });
    return () => { cancelAnimation(bar); cancelAnimation(drag); };
  }, [toast.id, toast.duration, bar, drag]);
  const swipe = Gesture.Pan().activeOffsetY([-8, 8]).onUpdate(event => { drag.value = Math.min(16, event.translationY); }).onEnd(event => {
    if (event.translationY < -40 || event.velocityY < -600) { dismissing.value = true; runOnJS(close)(); }
    else drag.value = withSpring(0, SPRINGS.snappy);
  }).onFinalize(() => { if (!dismissing.value) drag.value = withSpring(0, SPRINGS.snappy); });
  const enter = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, progress.value)), transform: reduced ? [] : [{ translateY: -60 * (1 - progress.value) + drag.value }] }));
  const countdownStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: Math.max(0, bar.value) }], transformOrigin: "left center" }));

  const visual = VISUALS[toast.variant];

  /* The confirmation pill: no rail, no icon, no timer bar — the web draws the
     same shape for the same reason. */
  if (toast.variant === "subtle") {
    return (
      <GestureDetector gesture={swipe}><Animated.View pointerEvents={visible ? "auto" : "none"} accessibilityElementsHidden={!visible} importantForAccessibility={visible ? "auto" : "no-hide-descendants"} style={[enter, { width, maxWidth: MAX_CARD_WIDTH }]}>
        <Pressable accessibilityRole="alert" accessibilityLabel={toast.message} onPress={close}>
          <View style={[styles.subtlePill, popupShadow()]}>
            <Text style={styles.subtleText} numberOfLines={2}>
              {toast.message}
            </Text>
          </View>
        </Pressable>
      </Animated.View></GestureDetector>
    );
  }

  return (
    <GestureDetector gesture={swipe}><Animated.View pointerEvents={visible ? "auto" : "none"} accessibilityElementsHidden={!visible} importantForAccessibility={visible ? "auto" : "no-hide-descendants"} style={[enter, { width, maxWidth: MAX_CARD_WIDTH }]}>
      <Pressable
        accessibilityRole={toast.variant === "error" ? "alert" : "text"}
        accessibilityLabel={toast.message}
        accessibilityHint={toast.description}
        onPress={close}
        style={({ pressed }) => pressed && styles.pressed}
      >
        <View style={[styles.card, popupShadow()]}>
          {/* The accent rail carries the variant colour without tinting the
              glass, exactly like the web card. */}
          <View style={[styles.rail, { backgroundColor: visual.accent }]} />

          <View style={styles.body}>
            <View style={styles.iconWrap}>
              <Ionicons name={visual.icon} size={18} color={visual.accent} />
            </View>

            <View style={styles.copy}>
              <Text style={styles.message} numberOfLines={3}>
                {toast.message}
              </Text>
              {toast.description ? (
                <Text style={styles.description} numberOfLines={3}>
                  {toast.description}
                </Text>
              ) : null}
            </View>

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

          {toast.duration > 0 ? (
            <View style={styles.barTrack}>
              <Animated.View
                style={[
                  styles.barFill,
                  countdownStyle,
                  {
                    backgroundColor: visual.accent,
                    width: "100%",
                  },
                ]}
              />
            </View>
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
    gap: 8,
    zIndex: 999,
  },
});

const makeStyles = () =>
  StyleSheet.create({
    card: {
      width: "100%",
      borderRadius: 18,
      overflow: "hidden",
      backgroundColor: COLORS.surfaceSolid,
      borderWidth: 1,
      borderColor: GLASS.borderStrong,
    },
    rail: { position: "absolute", left: 0, top: 0, bottom: 0, width: 3 },
    body: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 11,
      paddingVertical: 13,
      paddingLeft: 15,
      paddingRight: 13,
    },
    iconWrap: { paddingTop: 1 },
    copy: { flex: 1, minWidth: 0 },
    message: { color: COLORS.text, fontSize: 14, fontWeight: "700", lineHeight: 19 },
    description: { marginTop: 2, color: COLORS.muted, fontSize: 12.5, lineHeight: 17 },
    action: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, alignSelf: "center" },
    actionLabel: { fontSize: 12.5, fontWeight: "800" },
    barTrack: { height: 2, width: "100%", backgroundColor: "transparent" },
    barFill: { height: 2, opacity: 0.55 },
    subtlePill: {
      alignSelf: "center",
      maxWidth: "100%",
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 8,
      backgroundColor: COLORS.surfaceSolid,
      borderWidth: 1,
      borderColor: GLASS.border,
    },
    subtleText: { color: COLORS.text, fontSize: 12.5, fontWeight: "700", textAlign: "center" },
    pressed: { opacity: 0.86 },
  });
