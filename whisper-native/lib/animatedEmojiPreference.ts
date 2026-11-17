/**
 * Animated Emojis preference (native).
 *
 * Same contract as the web preference: persisted in AsyncStorage, hydrated
 * once at startup (`loadAnimatedEmojiPreference` from the root layout), and
 * defaulting to On unless the OS requests reduced motion. A value flipped in
 * this process is never overwritten by a slow hydration read.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import { AccessibilityInfo } from "react-native";

const KEY = "whisper:animated-emojis-enabled";

let enabled = true;
let chosenThisProcess = false;
let reducedMotion = false;

export async function loadAnimatedEmojiPreference(): Promise<void> {
  try {
    const [stored, reduce] = await Promise.all([
      AsyncStorage.getItem(KEY),
      AccessibilityInfo.isReduceMotionEnabled().catch(() => false),
    ]);
    reducedMotion = reduce;
    if (chosenThisProcess) return;
    if (stored === "false") enabled = false;
    else if (stored === "true") enabled = true;
    else enabled = !reduce;
  } catch {
    /* Keep the default; the next launch tries again. */
  }
}

export function setAnimatedEmojisEnabled(value: boolean): void {
  chosenThisProcess = true;
  enabled = value;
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
