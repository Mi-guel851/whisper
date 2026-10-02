import AsyncStorage from "@react-native-async-storage/async-storage";
import { Linking, Platform } from "react-native";

/**
 * ALWAYS-ON PRESENCE — the install-time deal WhatsApp makes with the phone.
 *
 * Android's battery management kills backgrounded apps that it judges
 * "optimisable", and a killed app cannot hold a realtime channel, cannot ring
 * for an incoming call and cannot draw a message notification until the next
 * cold start. WhatsApp survives because it is whitelisted from battery
 * optimization at the user's request. Whisper asks for the same exemption once,
 * right after sign-in, and then never again — the answer is a device-local
 * preference, not data.
 *
 * The settings screens are opened through plain Android intent actions rather
 * than a native module: `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` (the one-tap
 * "Allow" dialog) needs the package uri as intent data, which
 * `Linking.sendIntent` cannot attach, so the per-app page of this app's own
 * settings is the one-tap equivalent — the battery-optimization switch sits on
 * it on every stock Android — and the all-apps exemption list is the fallback.
 */

const PROMPTED_KEY = "whisper:background-presence-prompted";

/** One prompt per install, ever. A dismissed prompt never returns. */
export async function shouldPromptBackgroundPresence(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  try {
    const seen = await AsyncStorage.getItem(PROMPTED_KEY);
    return seen !== "1";
  } catch {
    return false;
  }
}

export async function markBackgroundPresencePrompted(): Promise<void> {
  try {
    await AsyncStorage.setItem(PROMPTED_KEY, "1");
  } catch {
    /* A storage hiccup means one extra prompt some day — harmless. */
  }
}

/**
 * Opens the system page where this app's battery exemption lives.
 *
 * Order matters: the app-details page first (one switch, about this app),
 * then the system-wide exemption list if the device refuses the first,
 * then the generic app settings as the last resort.
 */
export async function openBatteryOptimizationSettings(): Promise<void> {
  const actions = [
    "android.settings.APPLICATION_DETAILS_SETTINGS",
    "android.settings.IGNORE_BATTERY_OPTIMIZATIONS_SETTINGS",
    "android.settings.SETTINGS",
  ];
  for (const action of actions) {
    try {
      await Linking.sendIntent(action);
      return;
    } catch {
      /* try the next action */
    }
  }
  try {
    await Linking.openSettings();
  } catch {
    /* Nothing left to try; the prompt simply closes. */
  }
}

/** The system notifications page for this app, for the same always-on story. */
export async function openNotificationSettings(): Promise<void> {
  try {
    await Linking.sendIntent("android.settings.APP_NOTIFICATION_SETTINGS");
    return;
  } catch {
    /* fall through */
  }
  try {
    await Linking.openSettings();
  } catch {
    /* nothing left to try */
  }
}
