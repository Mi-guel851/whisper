import * as Haptics from "expo-haptics";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

/**
 * Tactile feedback.
 *
 * The same four intents the web app exposes (`HAPTIC.tap` / `select` /
 * `success` / `warning`), so a screen ported from the site keeps its feedback
 * without re-deciding what a press should feel like. On Android the pattern is
 * expressed through `Haptics.performAndroidHapticsAsync`, which is the only
 * expo-haptics API that can produce more than a single tick; on iOS the same
 * intent maps to the Taptic Engine's impact/notification styles.
 *
 * THE SWITCH IS A DEVICE PREFERENCE, NOT A SESSION FLAG.
 *
 * Settings has offered "Haptics" for a while, but `setHapticsEnabled` only
 * changed a module variable: every cold start turned feedback back on. A user
 * who turned it off because their phone's vibration is disruptive had to turn
 * it off again every launch. It is now persisted (`whisper:haptics-enabled`)
 * and hydrated once at startup. A stored value is applied only if the user has
 * not already flipped the switch in this process, so a slow storage read can
 * never undo a deliberate choice.
 *
 * expo-haptics itself still respects the device: a phone with vibration off,
 * a device without a vibrator, or Android's own system haptics setting can all
 * suppress the effect. This module never tries to override that.
 */

export const HAPTIC = {
  /** Every button press — the most frequent, so the shortest. */
  tap: 20,
  /** A state committed: recording started, item selected. */
  select: 28,
  /** Two-pulse confirmation: locked, saved, sent. */
  success: [18, 34, 18],
  /** Rejected or destroyed: cancelled recording, failed send. */
  warning: [26, 44, 26],
} as const;

const HAPTICS_KEY = "whisper:haptics-enabled";

/** A user setting can turn these off; persisted in `lib/haptics.ts`. */
let enabled = true;
/** Set the moment the user flips the switch, so hydration cannot overwrite it. */
let chosenThisProcess = false;

/**
 * Reads the saved preference once per launch. Failure leaves the default on:
 * haptics are an enhancement, and storage being unavailable is not a reason to
 * make every press feel dead.
 */
export async function loadHapticsPreference(): Promise<void> {
  try {
    const stored = await AsyncStorage.getItem(HAPTICS_KEY);
    if (chosenThisProcess) return;
    if (stored === "false") enabled = false;
    else if (stored === "true") enabled = true;
  } catch {
    /* Keep the default; the next launch tries again. */
  }
}

export function setHapticsEnabled(value: boolean) {
  chosenThisProcess = true;
  enabled = value;
  void AsyncStorage.setItem(HAPTICS_KEY, value ? "true" : "false").catch(() => {
    /* Not persisted this time; the process still honours the choice. */
  });
}

export function hapticsEnabled() {
  return enabled;
}

type Intent = keyof typeof HAPTIC;

export function vibrate(intent: Intent = "tap") {
  if (!enabled) return;

  try {
    switch (intent) {
      case "success":
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        break;
      case "warning":
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        break;
      case "select":
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
        break;
      default:
        /* Android's CLOCK_TICK is deliberately the lightest available effect:
           the equivalent of `HAPTIC.tap`'s 20ms, which is meant to be felt and
           not noticed. iOS gets the light impact. */
        if (Platform.OS === "android") {
          void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Clock_Tick).catch(() => {});
        } else {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        }
        break;
    }
  } catch {
    /* Native calls can also throw synchronously. Promise rejections are handled
       above: a failed optional vibration must never become an app-wide incident. */
  }
}
