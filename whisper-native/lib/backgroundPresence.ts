import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Device from "expo-device";
import { Linking, Platform } from "react-native";

/**
 * Optional manufacturer battery-settings guidance. Native FCM can receive
 * notifications without a live React runtime or realtime channel. Battery
 * exemptions can help on restrictive devices; they don't guarantee delivery.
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

/**
 * True on Transsion handsets (Infinix / Tecno / itel). Their XOS battery and
 * auto-start managers are aggressive enough to delay or drop incoming-call
 * delivery unless Whisper is exempted, so the call-alert settings screen
 * shows manufacturer guidance there — and stays quiet everywhere else.
 * Manufacturer/brand strings vary by model ("Infinix", "TECNO", "itel"), so
 * any of them matches. Guidance only: nothing here promises delivery, and
 * Android force-stop still blocks every app until it is reopened.
 */
export function isTranssionDevice(): boolean {
  if (Platform.OS !== "android") return false;
  const identity = `${Device.manufacturer ?? ""} ${Device.brand ?? ""}`.toLowerCase();
  return /infinix|tecno|itel|transsion/.test(identity);
}

export type OemCallGuidance = {
  id: "transsion" | "xiaomi" | "oppo" | "vivo" | "samsung";
  sectionTitle: string;
  title: string;
  body: string;
  /** The force-stop truth, shown under every manufacturer's steps. */
  note: string;
};

const FORCE_STOP_NOTE =
  "Removing Whisper from Recents is fine — calls still arrive. Force-stopping " +
  "the app stops all notifications until you open Whisper again; no app can " +
  "ring after a force-stop.";

/**
 * Manufacturer call-reliability guidance, or null on stock Android.
 *
 * Several OEM skins run their own auto-start / battery managers on top of
 * Android's, and each buries the switches under different names. The copy
 * below names the switches as those skins label them; it is guidance, not a
 * promise — menu names drift between skin versions, and nothing here can
 * override a force-stop, Do Not Disturb or a revoked notification permission.
 * The buttons under the panel open Whisper's own battery / notification /
 * app settings pages, which is as deep as an app may link.
 *
 * `manufacturer`/`brand` are injectable so the matching is testable without a
 * device; production callers pass nothing and read `expo-device`.
 */
export function oemCallGuidance(
  manufacturer?: string | null,
  brand?: string | null
): OemCallGuidance | null {
  if (Platform.OS !== "android") return null;
  const identity = `${manufacturer ?? Device.manufacturer ?? ""} ${brand ?? Device.brand ?? ""}`.toLowerCase();

  if (/infinix|tecno|itel|transsion/.test(identity)) {
    return {
      id: "transsion",
      sectionTitle: "Calls on Infinix and Tecno phones",
      title: "XOS can delay incoming calls",
      body:
        "Infinix, Tecno and itel phones manage background apps aggressively. For calls " +
        "to ring reliably: allow Whisper to auto-start, set Battery saver to " +
        "Unrestricted, and allow lock-screen notifications for Incoming calls.",
      note: FORCE_STOP_NOTE,
    };
  }
  if (/xiaomi|redmi|poco/.test(identity)) {
    return {
      id: "xiaomi",
      sectionTitle: "Calls on Xiaomi, Redmi and POCO phones",
      title: "MIUI / HyperOS can delay incoming calls",
      body:
        "Xiaomi's battery manager can stop Whisper from waking for a call. In App info " +
        "for Whisper: turn on Autostart, set Battery saver to No restrictions, and " +
        "allow lock-screen notifications for Incoming calls. If calls still arrive " +
        "late, also allow “Display pop-up windows while running in the background”.",
      note: FORCE_STOP_NOTE,
    };
  }
  if (/oppo|realme|oneplus/.test(identity)) {
    return {
      id: "oppo",
      sectionTitle: "Calls on OPPO, realme and OnePlus phones",
      title: "ColorOS / OxygenOS can delay incoming calls",
      body:
        "These phones freeze background apps to save battery. In App info for " +
        "Whisper: allow Auto-start (or Auto launch), set battery use to Allow " +
        "background activity / Don't optimize, and allow lock-screen notifications " +
        "for Incoming calls.",
      note: FORCE_STOP_NOTE,
    };
  }
  if (/vivo|iqoo/.test(identity)) {
    return {
      id: "vivo",
      sectionTitle: "Calls on vivo and iQOO phones",
      title: "Funtouch / OriginOS can delay incoming calls",
      body:
        "vivo's background manager can keep Whisper asleep through a call. Allow " +
        "Whisper to auto-start, permit high background power consumption (or set " +
        "battery use to unrestricted), and allow lock-screen notifications for " +
        "Incoming calls.",
      note: FORCE_STOP_NOTE,
    };
  }
  if (/samsung/.test(identity)) {
    return {
      id: "samsung",
      sectionTitle: "Calls on Samsung phones",
      title: "One UI battery care can delay incoming calls",
      body:
        "Samsung may put Whisper to sleep if it is rarely opened. Set Whisper's " +
        "battery use to Unrestricted, make sure it is not in Sleeping or Deep " +
        "sleeping apps, and allow lock-screen notifications for Incoming calls.",
      note: FORCE_STOP_NOTE,
    };
  }
  return null;
}

