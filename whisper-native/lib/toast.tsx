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
import { COLORS, GLASS, popupShadow, withAlpha } from "./theme";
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
export type ToastPlacement = "top" | "bottom";

type ToastAction = { label: string; onPress: () => void };

type Toast = {
  id: number;
  message: string;
  /** The second line — what happened, or what to try next. */
  description?: string;
  /** One-tap remedy ("Retry"), shown at the card's trailing edge. */
  action?: ToastAction;
  variant: ToastVariant;
  /** Top by default; bottom for confirmations tied to the composer/thumb. */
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
        placement: options?.placement ?? "top",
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
  const cardWidth = Math.min(Math.max(0, width - 24), MAX_CARD_WIDTH);
  const top = retained.filter((toast) => toast.placement !== "bottom");
  const bottom = retained.filter((toast) => toast.placement === "bottom");
  const render = (list: Toast[]) => list.map((toast) => (
    <ToastCard
      key={toast.id}
      toast={toast}
      visible={toasts.some(current => current.id === toast.id)}
      onExit={() => setRetained(current => current.filter(item => item.id !== toast.id))}
      width={cardWidth}
      onDismiss={onDismiss}
    />
  ));

  return (
    <>
      <View pointerEvents="box-none" style={[styles.stack, { top: insets.top + 8 }]} accessibilityLiveRegion="polite">
        {render(top)}
      </View>
      <View pointerEvents="box-none" style={[styles.stack, { bottom: insets.bottom + 16 }]} accessibilityLiveRegion="polite">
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
    progress.value = reduced ? withTiming(visible ? 1 : 0, { duration: 120 }, done) : withSpring(visible ? 1 : 0, SPRINGS.sheet, done);
    return () => cancelAnimation(progress);
  }, [visible, reduced, progress, complete]);
  useEffect(() => () => { cancelAnimation(drag); }, [drag]);
  const swipe = Gesture.Pan().activeOffsetY([-8, 8]).onUpdate(event => { drag.value = Math.min(16, event.translationY); }).onEnd(event => {
    if (event.translationY < -40 || event.velocityY < -600) { dismissing.value = true; runOnJS(close)(); }
    else drag.value = withSpring(0, SPRINGS.snappy);
  }).onFinalize(() => { if (!dismissing.value) drag.value = withSpring(0, SPRINGS.snappy); });
  const enter = useAnimatedStyle(() => {
    const from = toast.placement === "bottom" ? 60 : -60;
    return {
      opacity: Math.max(0, Math.min(1, progress.value)),
      transform: reduced ? [] : [{ translateY: from * (1 - progress.value) + drag.value }],
    };
  });

  const visual = VISUALS[toast.variant];

  /* The confirmation pill: no rail, no icon, no timer bar — a short iOS
     confirmation that hugs its words instead of stretching across the screen. */
  if (toast.variant === "subtle") {
    return (
      <GestureDetector gesture={swipe}><Animated.View pointerEvents={visible ? "auto" : "none"} accessibilityElementsHidden={!visible} importantForAccessibility={visible ? "auto" : "no-hide-descendants"} style={enter}>
        <Pressable accessibilityRole="alert" accessibilityLabel={toast.message} onPress={close}>
          <View style={[styles.subtlePill, { maxWidth: width }, popupShadow()]}>
            <Text style={styles.subtleText} numberOfLines={2}>
              {toast.message}
            </Text>
          </View>
        </Pressable>
      </Animated.View></GestureDetector>
    );
  }

  return (
    <GestureDetector gesture={swipe}><Animated.View pointerEvents={visible ? "auto" : "none"} accessibilityElementsHidden={!visible} importantForAccessibility={visible ? "auto" : "no-hide-descendants"} style={enter}>
      <Pressable
        accessibilityRole={toast.variant === "error" ? "alert" : "text"}
        accessibilityLabel={toast.message}
        accessibilityHint={toast.description}
        onPress={close}
        style={({ pressed }) => pressed && styles.pressed}
      >
        <View style={[styles.card, { maxWidth: width, borderColor: withAlpha(visual.accent, 0.34) }, popupShadow()]}>
          <View style={styles.iconWrap}>
            <Ionicons name={visual.icon} size={16} color={visual.accent} />
          </View>

          <View style={styles.copy}>
            <Text style={styles.message} numberOfLines={2}>
              {toast.message}
            </Text>
            {toast.description ? (
              <Text style={styles.description} numberOfLines={2}>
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
    left: 12,
    right: 12,
    alignItems: "center",
    gap: 6,
    zIndex: 999,
  },
});

const makeStyles = () =>
  StyleSheet.create({
    /* The width is the text's, up to the screen/`MAX_CARD_WIDTH` cap. The old
       card forced `width: 100%`, so "Link copied!" was a full-width bar and a
       real error became a paragraph. */
    card: {
      alignSelf: "center",
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
      maxWidth: "100%",
      borderRadius: 22,
      overflow: "hidden",
      paddingVertical: 9,
      paddingHorizontal: 12,
      backgroundColor: COLORS.surfaceSolid,
      borderWidth: 1,
      borderColor: GLASS.borderStrong,
    },
    iconWrap: { paddingTop: 1 },
    copy: { flexShrink: 1, minWidth: 0 },
    message: { color: COLORS.text, fontSize: 13.5, fontWeight: "700", lineHeight: 18 },
    description: { marginTop: 1, color: COLORS.muted, fontSize: 12, lineHeight: 16 },
    action: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 8, alignSelf: "center" },
    actionLabel: { fontSize: 12.5, fontWeight: "800" },
    subtlePill: {
      alignSelf: "center",
      maxWidth: "100%",
      borderRadius: 999,
      paddingHorizontal: 13,
      paddingVertical: 7,
      backgroundColor: COLORS.surfaceSolid,
      borderWidth: 1,
      borderColor: GLASS.border,
    },
    subtleText: { color: COLORS.text, fontSize: 12.5, fontWeight: "700", lineHeight: 17, textAlign: "center" },
    pressed: { opacity: 0.86 },
  });
