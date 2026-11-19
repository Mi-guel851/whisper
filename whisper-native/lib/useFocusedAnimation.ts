import { useContext, useEffect } from 'react';
import { NavigationContext } from 'expo-router/react-navigation';
import { AccessibilityInfo, AppState } from 'react-native';

// One pair of OS listeners for all focused placeholders, not one per shape.
const listeners = new Set<() => void>();
let foreground = AppState.currentState === 'active';
let reduced = true;
let generation = 0;
let motionEvents = 0;
let appSub: { remove(): void } | null = null;
let reduceSub: { remove(): void } | null = null;
const notify = () => { for (const listener of [...listeners]) listener(); };
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!appSub) {
    const ticket = ++generation, initialEvents = motionEvents;
    foreground = AppState.currentState === 'active';
    appSub = AppState.addEventListener('change', state => { foreground = state === 'active'; notify(); });
    reduceSub = AccessibilityInfo.addEventListener('reduceMotionChanged', value => { motionEvents++; reduced = value; notify(); });
    void AccessibilityInfo.isReduceMotionEnabled().then(value => {
      if (generation !== ticket || motionEvents !== initialEvents) return;
      reduced = value; notify();
    }).catch(() => {});
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      appSub?.remove(); reduceSub?.remove(); appSub = null; reduceSub = null;
      generation++; reduced = true;
    }
  };
}
/** Native resources stop in blur/background callbacks even if React freezes the
 * retained screen. Also works in pre-navigator startup placeholders. */
export function useFocusedAnimation(start: () => void, stop: () => void, enabled = true) {
  const navigation = useContext(NavigationContext);
  useEffect(() => {
    if (!enabled) { stop(); return; }
    let focused = navigation?.isFocused() ?? true;
    let running = false;
    let unsubscribe: (() => void) | undefined;
    const sync = () => {
      const next = focused && foreground && !reduced;
      if (running === next) return;
      running = next;
      if (next) start(); else stop();
    };
    const focus = () => { focused = true; unsubscribe ??= subscribe(sync); sync(); };
    const blur = () => { focused = false; sync(); unsubscribe?.(); unsubscribe = undefined; };
    const offFocus = navigation?.addListener('focus', focus);
    const offBlur = navigation?.addListener('blur', blur);
    if (focused) focus();
    return () => { offFocus?.(); offBlur?.(); blur(); };
  }, [navigation, start, stop, enabled]);
}
