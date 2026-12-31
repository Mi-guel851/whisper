import * as Haptics from "expo-haptics";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

/**
 * Tactile feedback — typed intents, one map (Phase A finesse).
 *
 * Call sites name what happened (`selection`, `threshold`, `toggle`, …),
 * never a platform effect; `HAPTIC_MAP` below is the single place that
 * decides what each intent feels like per platform. Android uses the
 * semantic `performAndroidHapticsAsync` effects (segment tick for browsing
 * a choice, toggle on/off for a switch, long-press for a hold); iOS uses
 * the Taptic Engine's selection/impact/notification generators. The four
 * legacy intents (`tap` / `select` / `success` / `warning`, shared with
 * the web app) keep their exact previous effects.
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

export type HapticIntent =
  | "tap"
  | "select"
  | "selection"
  | "success"
  | "warning"
  | "error"
  | "threshold"
  | "longPress"
  | "light"
  | "medium"
  | "heavy"
  | "toggle";

/**
 * The intent → platform-effect map, as data so guards can pin it.
 * `android` is an `AndroidHaptics` value (or a notification/impact route
 * for the legacy intents, whose Android behaviour predates the semantic
 * effects and is kept); `ios` is the generator family + style.
 */
export const HAPTIC_MAP = {
  tap: { android: "clock-tick", ios: "impact:light" },
  select: { android: "impact:medium", ios: "impact:medium" },
  selection: { android: "segment-tick", ios: "selection" },
  success: { android: "notification:success", ios: "notification:success" },
  warning: { android: "notification:warning", ios: "notification:warning" },
  error: { android: "reject", ios: "notification:error" },
  threshold: { android: "segment-tick", ios: "selection" },
  longPress: { android: "long-press", ios: "impact:medium" },
  light: { android: "clock-tick", ios: "impact:light" },
  medium: { android: "context-click", ios: "impact:medium" },
  heavy: { android: "long-press", ios: "impact:heavy" },
  toggle: { android: "toggle-on", ios: "selection" },
} as const satisfies Record<HapticIntent, { android: string; ios: string }>;

function fire(effect: Promise<void> | undefined) {
  void effect?.catch(() => {});
}

export function haptic(intent: HapticIntent = "tap") {
  if (!enabled) return;
  const android = Platform.OS === "android";
  try {
    switch (intent) {
      case "success":
        fire(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
        break;
      case "warning":
        fire(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
        break;
      case "error":
        if (android) fire(Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Reject));
        else fire(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error));
        break;
      case "select":
        fire(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
        break;
      case "selection":
      case "threshold":
        if (android) fire(Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Segment_Tick));
        else fire(Haptics.selectionAsync());
        break;
      case "longPress":
        if (android) fire(Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Long_Press));
        else fire(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
        break;
      case "medium":
        if (android) fire(Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Context_Click));
        else fire(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
        break;
      case "heavy":
        if (android) fire(Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Long_Press));
        else fire(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy));
        break;
      case "toggle":
        hapticToggle(true);
        break;
      case "tap":
      case "light":
      default:
        /* Android's CLOCK_TICK is deliberately the lightest available effect:
           the equivalent of `HAPTIC.tap`'s 20ms, which is meant to be felt and
           not noticed. iOS gets the light impact. */
        if (android) {
          fire(Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Clock_Tick));
        } else {
          fire(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
        }
        break;
    }
  } catch {
    /* Native calls can also throw synchronously. Promise rejections are handled
       above: a failed optional vibration must never become an app-wide incident. */
  }
}

/** A switch flipping: Android has distinct on/off effects; iOS ticks. */
export function hapticToggle(on: boolean) {
  if (!enabled) return;
  try {
    if (Platform.OS === "android") {
      fire(Haptics.performAndroidHapticsAsync(
        on ? Haptics.AndroidHaptics.Toggle_On : Haptics.AndroidHaptics.Toggle_Off
      ));
    } else {
      fire(Haptics.selectionAsync());
    }
  } catch {
    /* See haptic(): feedback must never become an incident. */
  }
}

/** Legacy name; every existing call site keeps working unchanged. */
export function vibrate(intent: HapticIntent = "tap") {
  haptic(intent);
}
