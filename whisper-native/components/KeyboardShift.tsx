import { useEffect, useRef } from "react";
import { Animated, Dimensions, Keyboard, Platform, TextInput, type KeyboardEvent, type StyleProp, type ViewStyle } from "react-native";

import { claimKeyboardLift, keyboardLiftClaimed, subscribeInputFocus } from "@/lib/keyboardLift";

/**
 * Lifts its children so the field being typed in sits above the keyboard.
 *
 * Edge-to-edge Android does not shrink the window when the keyboard opens, and
 * `KeyboardAvoidingView` with no behavior leaves the caret covered. This measures
 * the focused field after the keyboard is up and moves the page by only the
 * overlap, so a field that is already visible does not jump. iOS screens that
 * already cleared the keyboard are left alone.
 */
export function KeyboardShift({
  children,
  style,
  ownsModal = false,
  active = true,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Set inside a React Native Modal so this lift, not the root, owns the keyboard. */
  ownsModal?: boolean;
  /** False while the modal is closed, so a mounted-but-hidden sheet does not block the page lift. */
  active?: boolean;
}) {
  const shift = useRef(new Animated.Value(0)).current;
  const shiftRef = useRef(0);
  const keyboardTopRef = useRef(0);

  useEffect(() => {
    if (!ownsModal || !active) return;
    return claimKeyboardLift();
  }, [ownsModal, active]);

  useEffect(() => {
    let alive = true;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (delay: number) => {
      const timer = setTimeout(() => { timers.delete(timer); if (alive) apply(); }, delay);
      timers.add(timer);
    };
    if (!active) { shift.stopAnimation(); shift.setValue(0); shiftRef.current = 0; keyboardTopRef.current = 0; return; }
    const apply = () => {
      if (!alive) return;
      if (!ownsModal && keyboardLiftClaimed()) return;
      const keyboardTop = keyboardTopRef.current;
      if (keyboardTop <= 0) {
        if (shiftRef.current !== 0) {
          shiftRef.current = 0;
          Animated.timing(shift, { toValue: 0, duration: 180, useNativeDriver: true }).start();
        }
        return;
      }

      const input = focusedInput();
      if (!input) return;
      input.measureInWindow((_x, y, _width, height) => {
        if (!alive || !active || input !== focusedInput() || !height || keyboardTopRef.current <= 0) return;
        const top = keyboardTopRef.current;
        const overlap = y + height + 18 - top;
        const gap = top - (y + height + 18);
        const keyboardHeight = Math.max(0, Dimensions.get("window").height - top);
        let next = shiftRef.current;
        if (overlap > 8) {
          next = Math.max(shiftRef.current - overlap, -keyboardHeight);
        } else if (gap > 48 && shiftRef.current < 0) {
          next = Math.min(0, shiftRef.current + (gap - 24));
        } else {
          return;
        }
        if (Math.abs(next - shiftRef.current) < 4) return;
        shiftRef.current = next;
        Animated.timing(shift, { toValue: next, duration: 180, useNativeDriver: true }).start();
      });
    };

    const onShow = (event: KeyboardEvent) => {
      keyboardTopRef.current = keyboardTop(event);
      /* Wait for KeyboardAvoidingView's own padding so this only covers what is still hidden. */
      later(0);
    };
    const onHide = () => {
      keyboardTopRef.current = 0;
      shiftRef.current = 0;
      Animated.timing(shift, { toValue: 0, duration: 180, useNativeDriver: true }).start();
    };

    const showSub = Keyboard.addListener("keyboardDidShow", onShow);
    const hideSub = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", onHide);
    /* The keyboard is already up when focus moves to another field, so there
       is no layout settle to wait for — apply directly instead of creating a
       timer on every field switch inside a form or chat. */
    const unsubFocus = subscribeInputFocus(() => {
      if (keyboardTopRef.current > 0) apply();
    });

    return () => {
      alive = false;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      shift.stopAnimation();
      showSub.remove();
      hideSub.remove();
      unsubFocus();
    };
  }, [ownsModal, shift, active]);

  /* The page-level lift must fill the screen. Inside a Modal it wraps a
     popup: filling the screen there would stretch the wrapper to the full
     height and pin the dialog to the top edge instead of leaving it centred
     by the Modal's own layout — so modal lifts size to their content unless
     the caller passes an explicit layout via `style`. */
  const base = ownsModal ? { flex: 0, width: "100%" as const, alignItems: "center" as const } : { flex: 1 };
  return (
    <Animated.View style={[base, style, { transform: [{ translateY: shift }] }]}>
      {children}
    </Animated.View>
  );
}

function keyboardTop(event: KeyboardEvent) {
  const windowHeight = Dimensions.get("window").height;
  const screenY = event.endCoordinates.screenY;
  const height = event.endCoordinates.height;
  // An adjustResize window can already end above the keyboard. Its absolute
  // keyboard top is still valid; subtracting height again double-lifts forms.
  if (Number.isFinite(screenY) && screenY > 0) return screenY;
  return Math.max(0, windowHeight - height);
}

function focusedInput(): TextInput | null {
  const state = TextInput.State as unknown as { currentlyFocusedInput?: () => TextInput | null };
  const input = state.currentlyFocusedInput?.() ?? null;
  if (input && typeof input.measureInWindow === "function") return input;
  return null;
}
