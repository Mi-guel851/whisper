import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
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
  /* `Linking.openSettings()` is the ONLY one of these that carries this app's
     package: React Native implements it as ACTION_APPLICATION_DETAILS_SETTINGS
     with `package:<id>` data. `Linking.sendIntent("…APPLICATION_DETAILS_SETTINGS")`
     cannot attach that data (its signature is action + extras only) and lands on
     the list of every installed app instead — which is not what the button
     promises. The exemption list is the fallback, then plain Settings. */
  try {
    await Linking.openSettings();
    return;
  } catch {
    /* fall through */
  }
  for (const action of [
    "android.settings.IGNORE_BATTERY_OPTIMIZATIONS_SETTINGS",
    "android.settings.SETTINGS",
  ]) {
    try {
      await Linking.sendIntent(action);
      return;
    } catch {
      /* try the next action */
    }
  }
}

/**
 * The system notifications page for this app — optionally for one channel.
 *
 * `android.settings.APP_NOTIFICATION_SETTINGS` is documented to need the
 * package in `EXTRA_APP_PACKAGE`; without it the activity opens the list of
 * apps, not Whisper. Passing a channel id (API 26+) lands on that channel's own
 * page, which is what "Review call alert permissions" needs: the incoming-call
 * channel is the one whose sound and importance decide whether a lock screen
 * can ring at all.
 *
 * Returns whether a settings surface was opened, so the caller can show an
 * error instead of a dead button. Both attempts are silent — the caller owns
 * the message.
 */
export async function openNotificationSettings(channelId?: string): Promise<boolean> {
  if (Platform.OS !== "android") {
    try {
      await Linking.openSettings();
      return true;
    } catch {
      return false;
    }
  }

  const appPackage = Constants.expoConfig?.android?.package;
  const extras: Array<{ key: string; value: string | number | boolean }> = [];
  if (appPackage) {
    /* Settings.EXTRA_APP_PACKAGE */
    extras.push({ key: "android.provider.extra.APP_PACKAGE", value: appPackage });
  }
  if (channelId) {
    /* Settings.EXTRA_CHANNEL_ID */
    extras.push({ key: "android.provider.extra.CHANNEL_ID", value: channelId });
  }

  try {
    await Linking.sendIntent(
      "android.settings.APP_NOTIFICATION_SETTINGS",
      extras.length > 0 ? extras : undefined
    );
    return true;
  } catch {
    /* The activity is missing on some OEM builds — fall back to the app page. */
  }
  try {
    await Linking.openSettings();
    return true;
  } catch {
    return false;
  }
}
