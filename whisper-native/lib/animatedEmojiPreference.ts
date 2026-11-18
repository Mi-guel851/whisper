/**
 * Animated Emojis preference (native).
 *
 * Same contract as the web preference: persisted in AsyncStorage, hydrated
 * once at startup (`loadAnimatedEmojiPreference` from the root layout), and
 * defaulting to On — including under a reduced-motion request, because what is
 * switched off there is a 52px emoji performing once for three seconds, and the
 * Settings switch is one tap away for anyone who wants it still. A value flipped
 * in this process is never overwritten by a slow hydration read.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import { AccessibilityInfo } from "react-native";

const KEY = "whisper:animated-emojis-enabled";

let enabled = true;
let chosenThisProcess = false;
let reducedMotion = false;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
export function subscribeAnimatedEmojiPreference(listener: () => void) {
  listeners.add(listener); return () => { listeners.delete(listener); };
}

export async function loadAnimatedEmojiPreference(): Promise<void> {
  try {
    const [stored, reduce] = await Promise.all([
      AsyncStorage.getItem(KEY),
      AccessibilityInfo.isReduceMotionEnabled().catch(() => false),
    ]);
    reducedMotion = reduce;
    if (chosenThisProcess) { notify(); return; }
    if (stored === "false") enabled = false;
    else if (stored === "true") enabled = true;
    /* ON by default even when the OS asks for less motion — see the header. */
    else enabled = true;
    notify();
  } catch {
    /* Keep the default; the next launch tries again. */
  }
}

export function setAnimatedEmojisEnabled(value: boolean): void {
  chosenThisProcess = true;
  enabled = value;
  notify();
  void AsyncStorage.setItem(KEY, value ? "true" : "false").catch(() => {
    /* Not persisted this time; the process still honours the choice. */
  });
}

export function animatedEmojisEnabled(): boolean {
  return enabled;
}

export function animatedEmojiReducedMotion(): boolean {
  return reducedMotion;
}

/** Compatibility for the existing emoji picker and screen-effect renderer. */
export const isAnimatedEmojisEnabled = animatedEmojisEnabled;
