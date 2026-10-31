import AsyncStorage from "@react-native-async-storage/async-storage";
import { deactivatePushRecovery, dismissLockedPushAlert } from "./pushRecovery";
import * as FileSystem from "expo-file-system/legacy";

import {
  DEFAULT_PREVIEW_MODE,
  POLICY_FILE_NAME,
  SAFE_FALLBACK_PREVIEW_MODE,
  parseBubbles,
  parsePreviewMode,
  policyFileContents,
  type PreviewMode,
} from "./notificationPolicyCore";

/**
 * The device's notification policy: the preview mode and whether a user is
 * signed in on this phone.
 *
 * These are device settings, not account settings. They live in local storage
 * because the native notification path has to obey them while the app is not
 * running, and the server has no business knowing how a phone shows a lock
 * screen. Every change is mirrored to `documentDirectory` (the app's private
 * files directory, which expo-notifications reads as `filesDir`) through the
 * async legacy file API, so a data-only push arriving with the JavaScript
 * runtime asleep still gets the right presentation.
 */

const PREVIEW_KEY = "whisper:notification-preview-mode";
const SIGNED_IN_KEY = "whisper:notification-signed-in";
const BUBBLES_KEY = "whisper:notification-bubbles";

type PolicyState = { previewMode: PreviewMode; signedIn: boolean; bubbles: boolean };

let state: PolicyState | null = null;

async function load(): Promise<PolicyState> {
  if (state) return state;
  try {
    const [mode, signedIn, bubbles] = await Promise.all([
      AsyncStorage.getItem(PREVIEW_KEY),
      AsyncStorage.getItem(SIGNED_IN_KEY),
      AsyncStorage.getItem(BUBBLES_KEY),
    ]);
    // Never chosen on this device (null) gets the product default; anything
    // unreadable gets the safe fallback, never Full.
    state = {
      previewMode: mode === null ? DEFAULT_PREVIEW_MODE : parsePreviewMode(mode),
      signedIn: signedIn !== "false",
      // Bubbles are the one setting where an unreadable value resolves to off:
      // a floating window is not something a read failure may switch on.
      bubbles: parseBubbles(bubbles),
    };
  } catch (error) {
    console.warn("[notifications] policy could not be read; using defaults:", error);
    state = { previewMode: SAFE_FALLBACK_PREVIEW_MODE, signedIn: true, bubbles: false };
  }
  return state;
}

/** Writes the policy for the native side. Failure is logged, never thrown: the
 *  stored choice still applies on the next launch's sync. */
async function mirror(next: PolicyState): Promise<void> {
  const directory = FileSystem.documentDirectory;
  if (!directory) return;
  try {
    await FileSystem.writeAsStringAsync(`${directory}${POLICY_FILE_NAME}`, policyFileContents(next));
  } catch (error) {
    console.warn("[notifications] could not update the native policy:", error);
  }
}

export async function getMessagePreviewMode(): Promise<PreviewMode> {
  return (await load()).previewMode;
}

export async function setMessagePreviewMode(mode: PreviewMode): Promise<void> {
  const current = await load();
  const next: PolicyState = { ...current, previewMode: parsePreviewMode(mode) };
  state = next;
  try {
    await AsyncStorage.setItem(PREVIEW_KEY, next.previewMode);
  } catch (error) {
    console.warn("[notifications] could not save the preview setting:", error);
  }
  await mirror(next);
}

/** Whether a chat may be offered as an Android bubble. */
export async function getBubblesEnabled(): Promise<boolean> {
  return (await load()).bubbles;
}

export async function setBubblesEnabled(enabled: boolean): Promise<void> {
  const current = await load();
  const next: PolicyState = { ...current, bubbles: enabled === true };
  state = next;
  try {
    await AsyncStorage.setItem(BUBBLES_KEY, next.bubbles ? "true" : "false");
  } catch (error) {
    console.warn("[notifications] could not save the bubbles setting:", error);
  }
  await mirror(next);
}

/**
 * Signed-out devices present nothing. Set to false on sign-out, and back to true
 * on sign-in. Set before anything else on sign-out, so a push racing the sign-out
 * is not shown for the account that just left.
 */
export async function setNotificationsSignedIn(signedIn: boolean): Promise<void> {
  if (!signedIn) deactivatePushRecovery();
  else dismissLockedPushAlert();
  const current = await load();
  const next: PolicyState = { ...current, signedIn };
  state = next;
  try {
    await AsyncStorage.setItem(SIGNED_IN_KEY, signedIn ? "true" : "false");
  } catch (error) {
    console.warn("[notifications] could not save the sign-in state:", error);
  }
  await mirror(next);
}

/** Re-writes the stored policy to the native side. Run once per launch. */
export async function syncNativeNotificationPolicy(): Promise<void> {
  await mirror(await load());
}

