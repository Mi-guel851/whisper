import { AccessibilityInfo } from "react-native";
import { useSyncExternalStore } from "react";
let reduced = true;
let ready = false;
let os: { remove: () => void } | null = null;
const listeners = new Set<() => void>();
function update(value: boolean) { ready = true; if (reduced === value) return; reduced = value; for (const listener of listeners) listener(); }
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!os) {
    os = AccessibilityInfo.addEventListener("reduceMotionChanged", update);
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (listeners.size) update(Boolean(value)); }).catch(() => update(true));
  }
  return () => { listeners.delete(listener); if (!listeners.size) { os?.remove(); os = null; } };
}
export const getReducedMotion = () => reduced;
export const motionPreferenceReady = () => ready;
export const useReducedMotion = () => useSyncExternalStore(subscribe, getReducedMotion, () => true);
