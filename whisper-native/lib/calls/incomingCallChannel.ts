/**
 * THE INCOMING-CALL CHANNEL — the side-effect half.
 *
 * `incomingCallChannelCore.ts` holds the values; this file talks to Android.
 * Everything here is guarded: on iOS, in Expo Go, and on a build that predates
 * the config plugin, the calls are no-ops and the rest of the app is unaffected.
 *
 * THE RINGTONE IS THE PHONE'S, NOT OURS
 *
 * An incoming Whisper call rings with the device's default phone ringtone,
 * volume and silent-mode behaviour. There is no bundled ringtone in this path
 * and no code that plays one: the sound belongs to the channel
 * (`whisper_incoming_calls_v2`), which the patched channel manager creates with
 * `Settings.System.DEFAULT_RINGTONE_URI`. Android plays it, Android stops it
 * when the notification is dismissed, and Android decides whether it is heard
 * at all (silent, vibrate, Do Not Disturb, notification permission).
 *
 * RE-ASSERTING ON LAUNCH, WITHOUT STEALING THE USER'S CHOICE
 *
 * A channel's sound is fixed when it is created, and the phone's default
 * ringtone can change afterwards. `ensureIncomingCallChannel()` is called on
 * launch and on resume: it creates the channel if it is missing and otherwise
 * asks for its sound to be the CURRENT default ringtone. Android ignores that
 * update for a channel the user has changed by hand, which is the correct
 * behaviour — the phone's owner wins. The channel is never deleted and
 * recreated: doing that would reset a user's importance, vibration and
 * lock-screen choices on every launch.
 */
import * as Notifications from "expo-notifications";
import { NativeModules, Platform } from "react-native";

import {
  DEFAULT_RINGTONE_SENTINEL,
  RINGING_CHANNEL_ID,
  ringingChannelInput,
  ringingNotificationIdentifier,
  remainingRingMs,
  isPresentedRingingNotification,
} from "./incomingCallChannelCore";

export {
  RINGING_CHANNEL_ID,
  isRingingCallPush,
  ringingNotificationIdentifier,
} from "./incomingCallChannelCore";

/** True when this build can create a channel at all (Android 8+). */
export function incomingCallChannelSupported(): boolean {
  return Platform.OS === "android";
}

/**
 * Creates or refreshes the ringing channel. Returns false when the platform
 * cannot (or refused) — which is not an error: the push still arrives on the
 * fallback channel, just without the ringtone.
 */
export async function ensureIncomingCallChannel(): Promise<boolean> {
  if (!incomingCallChannelSupported()) return false;
  try {
    const input = ringingChannelInput();
    await Notifications.setNotificationChannelAsync(RINGING_CHANNEL_ID, {
      name: input.name,
      description: input.description,
      importance: Notifications.AndroidImportance.MAX,
      /* The sentinel, resolved by the patched channel manager into the phone's
         live default ringtone. A literal filename here would be a bundled
         sound — the thing this whole path exists to avoid. */
      sound: input.sound === DEFAULT_RINGTONE_SENTINEL ? DEFAULT_RINGTONE_SENTINEL : null,
      vibrationPattern: input.vibrationPattern,
      enableVibrate: input.enableVibrate,
      enableLights: input.enableLights,
      showBadge: input.showBadge,
      /* The caller's permitted display name is shown; message content never
         appears on this channel because nothing writes it there. */
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      audioAttributes: {
        usage: Notifications.AndroidAudioUsage.NOTIFICATION_RINGTONE,
        contentType: Notifications.AndroidAudioContentType.SONIFICATION,
      },
      bypassDnd: input.bypassDnd,
    });
    return true;
  } catch (error) {
    console.warn("[calls] incoming-call channel could not be created", error);
    return false;
  }
}

/**
 * Removes the ringing notification, which is also what stops the ringtone:
 * Android ends a notification channel's sound when the notification goes away.
 *
 * Called on terminal paths — answered, declined, caller cancelled, ring
 * window expired and call failed. Dismissal is best-effort and depends on OS
 * delivery; real devices must verify that the channel sound stops. Idempotent:
 * dismissing something already gone is a no-op.
 */
export async function dismissIncomingCallNotification(
  callId: string | null | undefined
): Promise<void> {
  const identifier = ringingNotificationIdentifier(callId);
  if (!identifier || !incomingCallChannelSupported()) return;
  try {
    await Notifications.dismissNotificationAsync(identifier);
  } catch {
    /* Already gone, or a platform without a tray. */
  }
}

/** Native terminal actions must also suppress the JS cold-start unread sweep.
 * An explicit Answer/Decline intent may still bootstrap the verified call to
 * complete the user's action; ordinary recovery must not resurrect it.
 *
 * Two native records answer, either of which is sufficient: the ring
 * tombstone (stopped-timestamp prefs) and the authoritative Kotlin state
 * machine, whose terminal states (DECLINED/CANCELLED/MISSED/ENDED/FAILED)
 * survive process death independently of any notification row. */
export async function wasIncomingCallStopped(callId: string | null | undefined): Promise<boolean> {
  const identifier = ringingNotificationIdentifier(callId);
  if (!identifier || Platform.OS !== "android") return false;
  const bridge = NativeModules.WhisperCallService as {
    isIncomingCallStopped?: (id: string) => Promise<boolean>;
    getNativeCallState?: () => Promise<{ callId?: string; state?: string } | null>;
  } | undefined;
  if (!bridge) return false;
  try {
    if (bridge.isIncomingCallStopped && await bridge.isIncomingCallStopped(identifier)) return true;
  } catch { /* fall through to the state record */ }
  try {
    const snapshot = bridge.getNativeCallState ? await bridge.getNativeCallState() : null;
    return !!snapshot && snapshot.callId === identifier &&
      (snapshot.state === "DECLINED" || snapshot.state === "CANCELLED" ||
        snapshot.state === "MISSED" || snapshot.state === "ENDED" ||
        snapshot.state === "FAILED");
  } catch { return false; }
}

const pendingPresentations = new Map<string, Promise<boolean>>();

/** Realtime-only arrivals need the same native ringtone notification as FCM.
 * Reuse the call-id tag, so concurrent delivery replaces one notification.
 * The native foreground service owns audio for both FCM and local arrivals. */
export function ensureIncomingCallNotification(options: {
  callId: string | null;
  conversationId: string;
  callerName: string;
  startedAt: number;
  isCurrent: () => boolean;
}): Promise<boolean> {
  if (Platform.OS !== "android") return Promise.resolve(true);
  const identifier = ringingNotificationIdentifier(options.callId);
  if (!identifier) return Promise.resolve(false);
  const pending = pendingPresentations.get(identifier);
  if (pending) return pending;
  const run = async () => {
    if (!options.isCurrent() || !remainingRingMs(options.startedAt)) return false;
    if (!await ensureIncomingCallChannel()) return false;
    const shown = await Notifications.getPresentedNotificationsAsync();
    if (!options.isCurrent()) return false;
    if (shown.some(row => isPresentedRingingNotification(row, identifier))) return true;
    // Persist the original deadline before scheduling: native timeout remains
    // correct if JS sleeps immediately after a delayed realtime arrival.
    const bridge = NativeModules.WhisperCallService as {
      prepareIncomingCall?: (id: string, deadlineAt: number) => Promise<boolean>;
    } | undefined;
    if (!bridge?.prepareIncomingCall) return false;
    const deadlineAt = Math.min(Date.now() + remainingRingMs(options.startedAt), options.startedAt + 30000);
    if (!await bridge.prepareIncomingCall(identifier, deadlineAt) || !options.isCurrent()) return false;
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: {
        title: options.callerName,
        body: "Incoming voice call",
        // Permit Expo to alert. Android 8+ obtains the actual sound from the
        // incoming-call channel, whose URI is the phone ringtone.
        sound: "default",
        vibrate: [0, 1000, 1000],
        categoryIdentifier: "whisper-call",
        data: { type: "call", route: "call", callId: options.callId,
          conversationId: options.conversationId, callerName: options.callerName },
      },
      trigger: { channelId: RINGING_CHANNEL_ID },
    });
    if (!options.isCurrent() || !remainingRingMs(options.startedAt)) {
      // Either operation can fail independently; a failed scheduler cleanup
      // must not leave an already presented notification ringing.
      await Promise.allSettled([
        Notifications.cancelScheduledNotificationAsync(identifier),
        Notifications.dismissNotificationAsync(identifier),
      ]);
      return false;
    }
    return true;
  };
  const task = run().catch(error => {
    console.warn("[calls] incoming ringtone notification unavailable", error);
    return false;
  }).finally(() => { if (pendingPresentations.get(identifier) === task) pendingPresentations.delete(identifier); });
  pendingPresentations.set(identifier, task);
  return task;
}


