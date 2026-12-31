import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { activeConversationId } from "./activeConversation";
import { MISSING_FUNCTION_CODES } from "./coins";
import { getMessagePreviewMode } from "./notificationPolicy";
import { allSoundChannels } from "./notificationSoundsCore";
import { restoreCustomChannelsOnLaunch, syncNotificationSoundsToServer } from "./notificationSounds";
import {
  isCurrentPushTokenOwner,
  pushTokenOwnerGeneration,
  readStoredPushToken,
  serializePushTokenMutation,
  writeStoredPushToken,
} from "./pushToken";
import type { PreviewMode } from "./notificationPolicyCore";
import { authRequest, supabase } from "./supabase";
import { deactivatePushRecovery, enrollPushRecovery } from "./pushRecovery";
import { COLORS } from "@/lib/theme";
import type { MessageNotificationAction } from "./messageNotificationActions";

/**
 * Push notifications (FCM on Android, APNs on iOS).
 *
 * THE TOKEN GOES THROUGH AN RPC, NOT AN UPSERT
 *
 * `public.device_tokens` is keyed on the token itself, because one physical
 * device holds one FCM token and the row has to be able to change hands when a
 * second account signs in on the same phone. A client-side upsert would need an
 * RLS update policy permissive enough to rewrite a row it does not own, and the
 * only honest version of that policy lets any caller reassign any token they can
 * name. `register_device_token` assigns to `auth.uid()` and ignores anything the
 * caller might prefer, so the same job needs no such policy.
 *
 * The direct upsert is kept as a fallback for exactly one case — a deployment
 * where the migration has not been applied yet — and it is detected on the
 * function-missing code rather than on any failure, so a genuine error still
 * surfaces instead of being retried into a second, quieter failure.
 *
 * WHAT THE PUSHES CARRY
 *
 * Every server push includes a `route` (the destination the web client would
 * navigate to) plus the ids for its type. `notificationTarget` in
 * `lib/notifications.ts` turns those into a screen; `handleNotificationResponse`
 * below is the tap handler, and it is also the cold-start path.
 */

/**
 * Foreground presentation.
 *
 * A message for the chat already on screen is not announced again: its bubble is
 * visible, and a banner over the same conversation is noise. Everything else is
 * shown as before. Background presentation is native (see
 * plugins/withWhisperNotifications.js) and never reaches this handler.
 */
try {
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const data = (notification.request.content.data ?? {}) as Record<string, unknown>;
      const conversationId = typeof data.conversationId === "string"
        ? data.conversationId
        : typeof data.conversation_id === "string" ? data.conversation_id : null;
      const openChat = AppState.currentState === "active" && data.type === "message" && conversationId !== null && conversationId === activeConversationId();
      return {
        shouldShowBanner: !openChat,
        shouldShowList: !openChat,
        shouldPlaySound: !openChat,
        shouldSetBadge: true,
      };
    },
  });
} catch (error) {
  console.warn("Notifications not available in Expo Go:", error);
}

/**
 * The notification categories — the button sets that appear under a banner.
 *
 * A call is the one notification where a tap is not enough: the user has to be
 * able to answer from the shade without unlocking, and the person calling has
 * five seconds of ringing to lose. A message is the second: WhatsApp-style
 * Reply / Mark as read / Mute is what makes an inbox notification actionable
 * without opening the app. A friend request is the third: Accept / Decline is the
 * whole job of the notification, so it should not need the app either.
 *
 * THE BINDING IS `data.categoryId`. Android's builder reads the category from
 * the *content*, and for a remote push that content is built from the FCM data
 * bundle — `NotificationData.categoryId` is literally `data["categoryId"]`.
 * The server therefore stamps `categoryId` on every Android alert, alongside
 * the older `categoryIdentifier` key the Capacitor renderer was written
 * against (`FCMMessagingService.java`). A payload that carries only
 * `categoryIdentifier` renders with no buttons at all — which is exactly the
 * bug these constants were reconciled for, so keep them equal to the ids in
 * `supabase/functions/_shared/pushPayload.ts`, whose `categoryForRoute` stamps
 * every route's category — message, call, missed call, friend request and the
 * generic `whisper-view` set alike. The Kotlin policy's `fallbackCategoryId`
 * only covers pushes from senders that stamp nothing.
 *
 * Registration happens once, at module load, before any push can be handled;
 * the identifiers are stable across releases so a category registered by an
 * older build still binds.
 */
export const CALL_CATEGORY_ID = "whisper-call";

export const MESSAGE_CATEGORY_ID = "whisper-message";

export const FRIEND_REQUEST_CATEGORY_ID = "whisper-friend-request";

export const MISSED_CALL_CATEGORY_ID = "whisper-missed-call";

/**
 * The generic pill set — View / Mark as read — for whisper, feed, coins,
 * verification, friend-accepted and default alerts. Must equal
 * `VIEW_CATEGORY_ID` in `supabase/functions/_shared/pushPayload.ts`, whose
 * `categoryForRoute` stamps it on those routes.
 */
export const VIEW_CATEGORY_ID = "whisper-view";

/** Every category id, for the guard that keeps the server's contract in step. */
export const NOTIFICATION_CATEGORY_IDS = [
  MESSAGE_CATEGORY_ID,
  CALL_CATEGORY_ID,
  FRIEND_REQUEST_CATEGORY_ID,
  MISSED_CALL_CATEGORY_ID,
  VIEW_CATEGORY_ID,
] as const;
/**
 * Write pills that the headless dispatcher (lib/headlessNotificationActions.ts)
 * can run without opening the app. Android action taps reach the background
 * task; iOS action taps do not (silent-push receipt only), so iOS keeps
 * opening the app until a native delegate path exists. Navigation pills
 * (View, Call back) and call Answer/Decline always open the app.
 */
export const HEADLESS_WRITE_OPENS_APP = Platform.OS !== "android";

export const MESSAGE_ACTIONS = {
  reply: "whisper-message-reply",
  read: "whisper-message-read",
  mute: "whisper-message-mute",
} as const;

void Notifications.setNotificationCategoryAsync(MESSAGE_CATEGORY_ID, [
  {
    identifier: MESSAGE_ACTIONS.reply,
    buttonTitle: "Reply",
    textInput: { submitButtonTitle: "Send", placeholder: "Write a reply" },
    options: { opensAppToForeground: HEADLESS_WRITE_OPENS_APP },
  },
  { identifier: MESSAGE_ACTIONS.read, buttonTitle: "Mark as read", options: { opensAppToForeground: HEADLESS_WRITE_OPENS_APP } },
  { identifier: MESSAGE_ACTIONS.mute, buttonTitle: "Mute 8h", options: { opensAppToForeground: HEADLESS_WRITE_OPENS_APP } },
]).catch((error) => console.warn("[push] message category unavailable:", error));

export function messageActionFromResponse(response: Notifications.NotificationResponse): MessageNotificationAction | null {
  if (response.actionIdentifier === MESSAGE_ACTIONS.reply) return "reply";
  if (response.actionIdentifier === MESSAGE_ACTIONS.read) return "read";
  if (response.actionIdentifier === MESSAGE_ACTIONS.mute) return "mute";
  /* "Mark as read" on a missed-call alert is the same job as on a message, and
     it is deliberately the same action: the message path proves the caller owns
     the conversation, marks the other person's messages read, stamps the
     conversation's read time and clears the chat's notification. A second
     implementation would be a second place to get that wrong. */
  if (response.actionIdentifier === MISSED_CALL_ACTIONS.read) return "read";
  return null;
}

/** The one missed-call button whose work is navigation rather than a write. */
export function missedCallActionFromResponse(
  response: Notifications.NotificationResponse
): "call_back" | null {
  return response.actionIdentifier === MISSED_CALL_ACTIONS.callback ? "call_back" : null;
}

export const FRIEND_ACTIONS = {
  accept: "whisper-friend-request-accept",
  decline: "whisper-friend-request-decline",
} as const;

/* Friend actions resolve in JavaScript (headless on Android, foreground on
   iOS), where the session and the backend checks are. */
void Notifications.setNotificationCategoryAsync(FRIEND_REQUEST_CATEGORY_ID, [
  { identifier: FRIEND_ACTIONS.accept, buttonTitle: "Accept", options: { opensAppToForeground: HEADLESS_WRITE_OPENS_APP } },
  {
    identifier: FRIEND_ACTIONS.decline,
    buttonTitle: "Decline",
    options: { opensAppToForeground: HEADLESS_WRITE_OPENS_APP, isDestructive: true },
  },
]).catch((error) => console.warn("[push] friend request category unavailable:", error));

export function friendActionFromResponse(response: Notifications.NotificationResponse): FriendAction | null {
  if (response.actionIdentifier === FRIEND_ACTIONS.accept) return "accept";
  if (response.actionIdentifier === FRIEND_ACTIONS.decline) return "decline";
  return null;
}

export type FriendAction = "accept" | "decline";

export type CallAction = "accept" | "decline";

/** The action identifiers, exported so the tap handler and tests agree. */
export const CALL_ACTIONS = {
  accept: "whisper-call-accept",
  decline: "whisper-call-decline",
} as const;

try {
  void Notifications.setNotificationCategoryAsync(CALL_CATEGORY_ID, [
    {
      identifier: CALL_ACTIONS.accept,
      buttonTitle: "Answer",
      options: { opensAppToForeground: true },
    },
    {
      identifier: CALL_ACTIONS.decline,
      buttonTitle: "Decline",
      options: { opensAppToForeground: true, isDestructive: true },
    },
  ]).catch((error) => console.warn("[push] call category unavailable:", error));
} catch (error) {
  console.warn("[push] call category unavailable:", error);
}

/**
 * A missed call is not an incoming one: "Answer" on a call that ended ten
 * minutes ago is a button that can only fail. Its own category carries the two
 * things a missed call actually offers — call the person back, or clear it —
 * and the server stamps it on the `missed_call` route
 * (`MISSED_CALL_CATEGORY_ID` in `_shared/pushPayload.ts`).
 */
export const MISSED_CALL_ACTIONS = {
  callback: "whisper-missed-call-back",
  read: "whisper-missed-call-read",
  /* "View" is not the same job as Call back (which dials) nor as Mark as read
     (which clears without opening anything). It opens the conversation the
     call belongs to — the same destination as tapping the alert, offered
     explicitly because a shade full of mixed alerts is not a place to expect
     people to know that. Three buttons is Android's limit, and all three do
     something different. */
  view: "whisper-missed-call-view",
} as const;

try {
  void Notifications.setNotificationCategoryAsync(MISSED_CALL_CATEGORY_ID, [
    {
      identifier: MISSED_CALL_ACTIONS.callback,
      buttonTitle: "Call back",
      options: { opensAppToForeground: true },
    },
    {
      identifier: MISSED_CALL_ACTIONS.view,
      buttonTitle: "View",
      options: { opensAppToForeground: true },
    },
    {
      identifier: MISSED_CALL_ACTIONS.read,
      buttonTitle: "Mark as read",
      options: { opensAppToForeground: HEADLESS_WRITE_OPENS_APP },
    },
  ]).catch((error) => console.warn("[push] missed call category unavailable:", error));
} catch (error) {
  console.warn("[push] missed call category unavailable:", error);
}

/**
 * "View" on a missed call: open the thread the call happened in.
 *
 * It is a NAVIGATION action, not a write, so it resolves to the same generic
 * path a tap takes (see `handleNotificationResponse`), which validates the
 * conversation id before it becomes a route parameter. Answering a call is a
 * write; looking at one is not.
 */
export function missedCallViewFromResponse(response: Notifications.NotificationResponse): boolean {
  return response.actionIdentifier === MISSED_CALL_ACTIONS.view;
}

/**
 * The generic pills: View / Mark as read.
 *
 * Every alert that is neither a message, a call nor a pending friend request
 * — a whisper, feed activity, coins, verification, a friend request that was
 * accepted, the default bucket — used to arrive as a bare row whose only move
 * was a tap. It now carries the two things such an alert honestly offers.
 * View is the tap destination, delivered through the tap handler below so the
 * two can never diverge. Mark as read is a write, resolved by the action
 * router's generic kind against the owned `notifications` row.
 *
 * Friend-accepted deliberately gets this set, not Message / View: its payload
 * names the accepter and `/friends` but no conversation id, so a Message pill
 * would have no thread to open. If a future payload carries a conversation
 * id, that is the moment to give it its own category.
 *
 * HEADLESS: View always opens the app (it is navigation). Mark as read runs
 * headless on Android via lib/headlessNotificationActions.ts and opens the
 * app on iOS, where action taps cannot reach a background task.
 */
export const VIEW_ACTIONS = {
  view: "whisper-view-view",
  read: "whisper-view-read",
} as const;

export type GenericAction = "view" | "read";

try {
  void Notifications.setNotificationCategoryAsync(VIEW_CATEGORY_ID, [
    {
      identifier: VIEW_ACTIONS.view,
      buttonTitle: "View",
      options: { opensAppToForeground: true },
    },
    {
      identifier: VIEW_ACTIONS.read,
      buttonTitle: "Mark as read",
      options: { opensAppToForeground: HEADLESS_WRITE_OPENS_APP },
    },
  ]).catch((error) => console.warn("[push] view category unavailable:", error));
} catch (error) {
  console.warn("[push] view category unavailable:", error);
}

export function genericActionFromResponse(
  response: Notifications.NotificationResponse
): GenericAction | null {
  if (response.actionIdentifier === VIEW_ACTIONS.view) return "view";
  if (response.actionIdentifier === VIEW_ACTIONS.read) return "read";
  return null;
}

export type PushRouteHint = {
  conversationId?: string;
  messageId?: string;
  notificationId?: string;
  /** Legacy friend-request pushes name the request, not a notification row. */
  requestId?: string;
  postId?: string;
  type?: string;
  route?: string;
  /** Call pushes carry the caller's identity for the ring overlay. */
  callerId?: string;
  callId?: string;
  callerName?: string | null;
  callerAvatar?: string | null;
  /**
   * Set only for a button pressed on a missed-call alert: "call_back" starts a
   * call to the conversation's other participant. `read` is deliberately NOT
   * here — it travels through the message action path, which already proves
   * ownership and marks the conversation read.
   */
  missedCallAction?: "call_back";
};

/**
 * Channels. The IDs are the contract with the server (`CHANNELS` in
 * `supabase/functions/_shared/pushPayload.ts`) and with every installed copy of
 * the app, so they never change. Android fixes a channel's sound and importance
 * at creation and lets the user override both, so these values are a starting
 * point, not a promise; the Settings screen says so.
 */
/**
 * The channel shape every category shares.
 *
 * `audioAttributes` is the difference between a "premium" Android notification
 * and one that behaves like a media player: with `NOTIFICATION`/`SONIFICATION`
 * the alert follows the phone's notification stream, so it respects notification
 * volume and Do Not Disturb instead of blasting through the media volume — and
 * Android does not skip the sound when media is muted.
 *
 * `bypassDnd` is offered on CALLS only. Android still requires the user to grant
 * Do Not Disturb access before this does anything (the system shows that switch
 * on the channel), so it is a request the person can refuse, not a bypass we
 * claim. A ringing phone in a meeting is the one alert worth asking for.
 */
function channelShape(
  importance: Notifications.AndroidImportance,
  sound: string | null,
  bypassDnd: boolean
): Omit<Notifications.NotificationChannelInput, "name"> {
  return {
    importance,
    // Expo treats null as no sound. Coalescing it to "default" makes the
    // Silent choice audible when Android first creates the channel.
    sound,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: COLORS.cyan,
    enableLights: true,
    enableVibrate: true,
    showBadge: true,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    audioAttributes: {
      usage: Notifications.AndroidAudioUsage.NOTIFICATION,
      contentType: Notifications.AndroidAudioContentType.SONIFICATION,
    },
    bypassDnd,
  };
}

/** The call category owns the one channel allowed to ask DND for an exception. */
const DND_EXEMPT_PREFIX = "calls_";

/** Importance per category, identical to the legacy channel for that category. */
function importanceForSoundCategory(category: string): Notifications.AndroidImportance {
  if (category === "call") return Notifications.AndroidImportance.MAX;
  if (category === "message") return Notifications.AndroidImportance.HIGH;
  return Notifications.AndroidImportance.DEFAULT;
}

const NOTIFICATION_CHANNELS = [
  {
    id: "messages_chime_v3",
    name: "Messages",
    importance: Notifications.AndroidImportance.HIGH,
    description: "Direct messages. What the notification shows follows your message preview setting.",
  },
  {
    id: "calls_chime_v3",
    name: "Calls",
    importance: Notifications.AndroidImportance.MAX,
    /* A RINGING call does not use this channel — it is delivered on
       `whisper_incoming_calls_v2`, whose sound is the phone's own default
       ringtone (lib/calls/incomingCallChannel.ts). This channel carries what
       is left: missed and cancelled calls, where the user's chosen sound is
       the right one. */
    description: "Missed and cancelled calls. A ringing call uses your phone's ringtone.",
  },
  {
    id: "friend_requests_chime_v3",
    name: "Friend requests",
    importance: Notifications.AndroidImportance.DEFAULT,
    description: "New friend requests and friend requests you have had accepted.",
  },
  {
    id: "whispers_chime_v3",
    name: "Whispers",
    importance: Notifications.AndroidImportance.HIGH,
    description: "Anonymous whispers sent to you.",
  },
  {
    id: "feed_chime_v3",
    name: "Feed activity",
    importance: Notifications.AndroidImportance.DEFAULT,
    description: "Replies, reactions and reposts on your posts and whispers.",
  },
  {
    id: "coins_chime_v3",
    name: "Coin activity",
    importance: Notifications.AndroidImportance.DEFAULT,
    description: "Coins received, transferred or refunded.",
  },
  {
    id: "general_chime_v3",
    name: "General",
    importance: Notifications.AndroidImportance.DEFAULT,
    description: "Announcements and other updates from Whisper.",
  },
] as const;

const PERMISSION_ASKED_KEY = "whisper:push-permission-asked";

/* WHICH CHANNELS THIS INSTALL HAS ALREADY DECLARED.
 *
 * Registering a device used to re-assert every channel on every launch: seven
 * category channels plus one per (category × built-in sound), all through the
 * bridge before the first screen could settle. An Android channel is immutable
 * once created, so those calls cannot change anything a previous launch did —
 * they are only needed when a channel might not exist yet (first run of an
 * install, or a new app version that added one).
 *
 * The stamp includes the app version so an update re-asserts the set, and a
 * schema number that must be bumped when a channel's OWN definition changes in
 * a JS-only OTA (the version stays the same in that case). The imported-sound
 * channels are still restored on every launch because their version and file
 * live on this device, not in the app version.
 */
const CHANNELS_READY_KEY = "whisper:notification-channels-ready";
// Schema 4 re-asserts the existing server-compatible IDs. Schema 3's readback
// guard deleted valid channels because Expo serializes every non-default URI as
// "custom" rather than returning its resource name. Android restores deleted
// channels (including user settings) when they are re-created with the same ID.
const CHANNEL_SCHEMA = 4;

async function ensureAndroidNotificationChannels(): Promise<void> {
  const stamp = `${CHANNEL_SCHEMA}:${appVersion()}`;
  try {
    if ((await AsyncStorage.getItem(CHANNELS_READY_KEY)) === stamp) {
      await restoreCustomChannelsOnLaunch();
      return;
    }
  } catch {
    /* No storage: fall through and assert the channels, which is harmless. */
  }

  /* SCHEMA 3 MIGRATES EVERY SOUND CHANNEL TO A NEW ID GENERATION (2026-10-28
     field report: every push rang with the SYSTEM notification sound instead
     of the saved Whisper sound). Devices whose v1/v2 channels were created
     while the APK could not resolve the sound resource — an install that
     predates the bundled sounds, or a channel first created before they
     existed; channels persist across app updates — got the system sound
     baked in: expo's channel manager silently falls back for a basename it
     cannot resolve (plugins/withWhisperNotifications.js). And a poisoned
     channel can NEVER be healed under its own id: Android fixes a channel's
     sound at creation, and recreating a deleted channel with the SAME id
     restores the deleted channel's settings (the platform's anti-circumvention
     rule). So the only migration is a fresh id generation — `_chime_v3` /
     `_<sound>_v3` — created now, with the resources bundled in app.json, and
     targeted by the server (supabase/functions/_shared/pushPayload.ts, which
     must stay in lockstep). The poisoned v1/v2 channels are deleted so they
     stop cluttering the system settings; per-channel importance tweaks on
     them are the accepted price of hearing the app's own voice again. The
     ringing call channel (`whisper_incoming_calls_v2`, owns the live system
     ringtone) and the imported-sound channels (`<stem>_custom_v<N>`, rebuilt
     from this device's file right after) are NOT deleted here. */
  const retiredChannelIds = [
    ...NOTIFICATION_CHANNELS.map(({ id }) => id.replace(/_chime_v3$/, "_chime_v1")),
    ...allSoundChannels().map(({ id }) => id.replace(/_v3$/, "_v2")),
  ];
  await Promise.all(
    retiredChannelIds.map((id) => Notifications.deleteNotificationChannelAsync(id).catch(() => undefined))
  );

  await Promise.all([
    ...NOTIFICATION_CHANNELS.map(({ id, name, importance, description }) =>
      Notifications.setNotificationChannelAsync(id, {
        name,
        description,
        ...channelShape(importance, "whisper_chime.wav", id.startsWith(DND_EXEMPT_PREFIX)),
      })
    ),
    /* The per-sound channels (category × built-in sound). A channel's sound
       is fixed at creation, so each combination is its own channel; creating
       an existing one again is a no-op for its sound. Importance matches the
       category's legacy channel so a sound choice never changes how loud a
       push is. The imported file's versioned `<stem>_custom_v<N>` channels
       are re-asserted right after (they name a file only this device has). */
    ...allSoundChannels().map(({ id, category, name, resource }) =>
      Notifications.setNotificationChannelAsync(id, {
        name,
        description: `Notification sound for ${name}.`,
        ...channelShape(importanceForSoundCategory(category), resource, category === "call"),
      })
    ),
  ]);

  /* Do not delete a channel based on Expo's `sound` readback. The SDK
     serializes the actual URI as only "custom", "default", or null; "custom"
     does NOT contain the raw resource name. Deleting a valid channel made
     every push fall back to the system channel. Android also restores a
     deleted channel's previous settings on same-ID recreation, so deletion
     cannot repair an immutable or user-customized sound. */

  try {
    await AsyncStorage.setItem(CHANNELS_READY_KEY, stamp);
  } catch {
    /* The next launch re-asserts; channel creation is idempotent. */
  }
  await restoreCustomChannelsOnLaunch();
}

/**
 * Registers this device for push, if the user has not turned pushes off.
 *
 * Returns the token once registration and device-preference sync complete, or
 * null when the resync is incomplete (including permission denied, a simulator,
 * the profile switch off, or a network failure). A registered token is retained
 * for sign-out even if a later preference sync fails.
 *
 * The system permission prompt is shown automatically once per install. After
 * that, it is shown again only when the user asks for pushes themselves (the
 * Settings switch, or Resync) — an automatic re-prompt on every launch is what
 * users learn to dismiss without reading.
 */
export async function registerForPushNotifications(
  userId: string,
  options: { prompt?: boolean } = {}
): Promise<string | null> {
  try {
    if (!Device.isDevice) {
      /* A simulator cannot receive an FCM/APNs token. Silent, because this is
         what every developer sees on their first run. */
      return null;
    }

    /* The user's own switch wins. NULL means on (`is distinct from false` in the
       triggers), and a profile row that has not loaded yet must not be read as
       "off". */
    const { data: profile } = await supabase
      .from("profiles")
      .select("push_notifications")
      .eq("id", userId)
      .maybeSingle();

    if ((profile as { push_notifications?: boolean | null } | null)?.push_notifications === false) {
      return null;
    }

    if (Platform.OS === "android") {
      /* FCM names the channel in its payload. Android will not reliably show
         a notification whose channel has never been created, so every
         server-side channel is asserted here — once per install/version, not
         once per launch (see ensureAndroidNotificationChannels). */
      await ensureAndroidNotificationChannels();
    }

    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;

    if (status !== "granted") {
      let asked = false;
      try {
        asked = (await AsyncStorage.getItem(PERMISSION_ASKED_KEY)) === "1";
      } catch {
        asked = false;
      }
      if (options.prompt || !asked) {
        try {
          await AsyncStorage.setItem(PERMISSION_ASKED_KEY, "1");
        } catch {
          /* Worst case the prompt is shown once more on the next launch. */
        }
        const requested = await Notifications.requestPermissionsAsync();
        status = requested.status;
      }
    }

    if (status !== "granted") return null;

    /* `getDevicePushTokenAsync` returns the raw FCM/APNs token the server's
       senders expect. `getExpoPushTokenAsync` would return an Expo relay token,
       which the Edge Functions cannot use — they post straight to FCM. */
    const token = await Notifications.getDevicePushTokenAsync();
    const value = token.data;

    if (typeof value !== "string" || !value) return null;

    const saved = await saveDeviceToken(value, Platform.OS === "ios" ? "ios" : "android", userId);
    return saved ? value : null;
  } catch {
    // Do not print errors that could contain a registration token or request body.
    console.warn("[push] device registration could not be completed");
    return null;
  }
}

/* The token store itself lives in `lib/pushToken.ts` — a leaf module, so
   `notificationSounds.ts` can read the token without importing this file and
   recreating the require cycle Metro used to warn about. Re-exported here so
   existing import sites keep working. */
export { clearStoredPushToken, readStoredPushToken } from "./pushToken";

/** A safe error code, never an error message that could echo a token or request. */
function tokenErrorCode(error: { code?: string | null } | null | undefined): string {
  // Only fixed, known codes are safe: even an error's `code` is untrusted data.
  switch (error?.code) {
    case "42501":
    case "23505":
    case "23514":
    case "42883":
    case "PGRST202":
    case "PGRST301":
    case "PGRST302":
      return error.code;
    default:
      return "other";
  }
}

/**
 * Register this installation for the expected signed-in account. Do not replace
 * the last revocable token until the server has actually accepted the new one.
 * Token changes and sign-out share a queue in pushToken.ts.
 */
export function saveDeviceToken(
  fcmToken: string,
  platform: "ios" | "android",
  userId: string
): Promise<boolean> {
  const generation = pushTokenOwnerGeneration(userId);
  return serializePushTokenMutation(async () => {
    if (!isCurrentPushTokenOwner(userId, generation)) return false;
    let sessionUserId: string | undefined;
    try {
      const { data: { session } } = await authRequest("getSession", () => supabase.auth.getSession());
      sessionUserId = session?.user?.id;
    } catch {
      console.warn("[push] token registration deferred: session unavailable");
      return false;
    }
    if (sessionUserId !== userId || !isCurrentPushTokenOwner(userId, generation)) {
      console.warn("[push] token registration deferred: account changed");
      return false;
    }
    const previous = await readStoredPushToken();
    if (!isCurrentPushTokenOwner(userId, generation)) return false;

    const v2 = await supabase.rpc("register_device_token_v2", {
      p_fcm_token: fcmToken,
      p_platform: platform,
      p_client_kind: "expo",
    });
    if (v2.error) {
      if (!MISSING_FUNCTION_CODES.has(v2.error.code ?? "")) {
        console.warn("[push] token registration failed (v2):", tokenErrorCode(v2.error));
        return false;
      }
      if (!isCurrentPushTokenOwner(userId, generation)) return false;
      const legacy = await supabase.rpc("register_device_token", {
        p_fcm_token: fcmToken,
        p_platform: platform,
      });
      if (legacy.error) {
        if (!MISSING_FUNCTION_CODES.has(legacy.error.code ?? "")) {
          console.warn("[push] token registration failed (legacy):", tokenErrorCode(legacy.error));
          return false;
        }
        if (!isCurrentPushTokenOwner(userId, generation)) return false;
        const { error } = await supabase
          .from("device_tokens")
          .upsert({ user_id: userId, fcm_token: fcmToken, platform }, { onConflict: "fcm_token" });
        if (error) {
          console.warn("[push] token registration failed (fallback):", tokenErrorCode(error));
          return false;
        }
      }
    }

    if (!(await writeStoredPushToken(fcmToken))) {
      // A token we cannot remember cannot be revoked on sign-out. Best effort
      // rollback is limited to this token and this account, never other devices.
      try {
        const { error } = await supabase.from("device_tokens").delete()
          .eq("fcm_token", fcmToken).eq("user_id", userId);
        if (error) console.warn("[push] unremembered token cleanup failed:", tokenErrorCode(error));
      } catch {
        console.warn("[push] unremembered token cleanup failed");
      }
      return false;
    }

    if (previous && previous !== fcmToken) {
      try {
        const { error } = await supabase.from("device_tokens").delete()
          .eq("fcm_token", previous).eq("user_id", userId);
        if (error) console.warn("[push] previous installation token cleanup failed:", tokenErrorCode(error));
      } catch {
        console.warn("[push] previous installation token cleanup failed");
      }
    }

    // A sign-out queued while the RPC was in flight will revoke the token we
    // just stored. Do not sync preferences for an account that has already left.
    if (!isCurrentPushTokenOwner(userId, generation)) return false;
    const previewSynced = await syncDeviceMessagePreview();
    const soundsSynced = await syncNotificationSoundsToServer();
    const recoverySynced = await enrollPushRecovery(userId, fcmToken,
      () => isCurrentPushTokenOwner(userId, generation));
    // The row may exist even when either preference sync failed. Keep the token
    // for revocation, but report an incomplete resync so an event can retry it.
    return previewSynced && soundsSynced === "synced" && recoverySynced && isCurrentPushTokenOwner(userId, generation);
  });
}

/**
 * Tells the server how THIS device's chat messages may be described in a push.
 *
 * The server builds each push from the mode stored on this device's token row,
 * so the setting has to reach it. It is written through an RPC that only
 * changes the row for the signed-in account's own token. Other devices on the
 * same account are not affected.
 *
 * Called after every successful registration, so a token that changed hands
 * or was refreshed picks up the stored choice again. Until the first success,
 * the server keeps its safe default, "sender".
 */
export async function syncDeviceMessagePreview(mode?: PreviewMode): Promise<boolean> {
  try {
    const token = await readStoredPushToken();
    if (!token) return false;
    const preview = mode ?? (await getMessagePreviewMode());
    const { data, error } = await supabase.rpc("set_device_message_preview", {
      p_fcm_token: token,
      p_mode: preview,
    });
    if (error) {
      console.warn("[push] message preview not synced:", tokenErrorCode(error));
      return false;
    }
    // false: this token is not owned by the signed-in account, so nothing changed.
    return data === true;
  } catch {
    console.warn("[push] message preview not synced");
    return false;
  }
}

/**
 * Keeps the server's copy of this device's token current.
 *
 * FCM rotates tokens without asking. Without this listener a rotated token stays
 * unregistered until the next cold start, and every push in between is lost.
 * The RPC assigns the new token to the signed-in user, so the listener can only
 * ever re-register this device for the account that is signed in.
 */
export function watchPushTokenRefresh(userId: string): () => void {
  if (!userId) return () => {};
  try {
    const subscription = Notifications.addPushTokenListener((token) => {
      if (token.type !== "android" && token.type !== "ios") return;
      if (typeof token.data !== "string" || !token.data) return;
      void saveDeviceToken(token.data, token.type, userId).catch(() =>
        console.warn("[push] refreshed token could not be registered")
      );
    });
    return () => subscription.remove();
  } catch {
    console.warn("[push] token refresh is unavailable");
    return () => {};
  }
}

/** Which button, if any, the user pressed on a call notification. */
export function callActionFromResponse(response: Notifications.NotificationResponse): CallAction | null {
  const action = response.actionIdentifier;
  if (action === CALL_ACTIONS.accept) return "accept";
  if (action === CALL_ACTIONS.decline) return "decline";
  return null;
}

export function routeHintFromNotification(notification: Notifications.Notification): PushRouteHint {
  const data = (notification.request.content.data ?? {}) as Record<string, unknown>;
  const rawRoute = typeof data.route === "string" ? data.route : undefined;
  /* The server's route vocabulary is the web client's. Two translations keep
     a tap (and the generic View pill, which is the tap) landing somewhere
     real on native: coin alerts route to `/premium`, which no native screen
     answers to — the coins screen is `/coins`; and a route that names its
     chat or post (`/chat/<id>`, `/public-feed?post=<id>`) still identifies
     the target when the payload's id keys are absent. Ids are only carried
     through here; the tap handler validates their shape before navigating. */
  const route = rawRoute?.startsWith("/premium") ? "/coins" : rawRoute;
  const routeConversationId = rawRoute ? /^\/chat\/([A-Za-z0-9-]+)/.exec(rawRoute)?.[1] : undefined;
  const routePostId = rawRoute ? /[?&]post=([A-Za-z0-9-]+)/.exec(rawRoute)?.[1] : undefined;

  return {
    conversationId: typeof data.conversationId === "string"
      ? data.conversationId
      : typeof data.conversation_id === "string"
        ? data.conversation_id
        : routeConversationId,
    messageId: typeof data.messageId === "string" ? data.messageId : typeof data.message_id === "string" ? data.message_id : undefined,
    notificationId: typeof data.notificationId === "string"
      ? data.notificationId
      : typeof data.notification_id === "string"
        ? data.notification_id
        : undefined,
    requestId: typeof data.requestId === "string"
      ? data.requestId
      : typeof data.request_id === "string"
        ? data.request_id
        : undefined,
    postId: typeof data.postId === "string"
      ? data.postId
      : typeof data.post_id === "string"
        ? data.post_id
        : routePostId,
    type: typeof data.type === "string" ? data.type : undefined,
    route,
    callerId:
      typeof data.callerId === "string"
        ? data.callerId
        : typeof data.caller_id === "string"
          ? data.caller_id
          : undefined,
    callId:
      typeof data.callId === "string" ? data.callId : typeof data.call_id === "string" ? data.call_id : undefined,
    callerName:
      typeof data.callerName === "string"
        ? data.callerName
        : typeof data.caller_name === "string"
          ? data.caller_name
          : null,
    callerAvatar:
      typeof data.callerAvatar === "string"
        ? data.callerAvatar
        : typeof data.caller_avatar === "string"
          ? data.caller_avatar
          : null,
  };
}

/**
 * Removes this device's presentation of one notification, by its identifier.
 *
 * The identifier is the tag the push was posted under: the conversation id for a
 * direct message, the notification id for a friend request. Dismissing is the
 * device's own business. It never changes server read state, because Android
 * removes a notification for many reasons that are not "the user read it".
 */
export async function dismissDeviceNotification(identifier: string): Promise<void> {
  if (!identifier || identifier.length > 200) return;
  try {
    await Notifications.dismissNotificationAsync(identifier);
  } catch {
    /* Already gone, or not a platform that keeps a tray. */
  }
}

/**
 * The tap handler, wired once at the root.
 *
 * Returns an unsubscribe function. `getLastNotificationResponseAsync` covers the
 * cold start: a tap that launched the app has already happened by the time this
 * runs, so the listener alone would miss it and the user would land on the feed
 * having just tapped an alert about a chat.
 */
/* Dedupe only the cold-start getLast... read racing the live listener for
   the SAME delivery. The identifier alone is the conversation id for DMs,
   so keying on it forever suppressed every later tap on that conversation
   in the same process. Key on delivery identity (date + message/
   notification/call id) and expire entries. */
const handledResponses = new Map<string, number>();
const HANDLED_RESPONSE_TTL_MS = 60_000;

export function handleNotificationResponse(
  handler: (
    hint: PushRouteHint,
    action: CallAction | null,
    messageAction: MessageNotificationAction | null,
    userText?: string,
    friendAction?: FriendAction | null
  ) => void
): () => void {
  /**
   * Runs one routed action under the session's current user, for the pills
   * this file dispatches itself (generic Mark as read, legacy friend
   * requests). The user id is read from the live session at press time, never
   * from the payload. No session, no action: the app has opened to sign-in,
   * which is the honest place for that press to land.
   */
  const dispatchRoutedAction = async (
    request:
      | { kind: "generic"; action: "read"; notificationId?: string; deviceNotificationId?: string }
      | { kind: "friend"; action: FriendAction; requestId: string }
  ): Promise<void> => {
    try {
      const { data: { session } } = await authRequest("getSession", () => supabase.auth.getSession());
      const userId = session?.user?.id;
      if (!userId) return;
      const { routeNotificationAction } = await import("./notificationActionRouter");
      await routeNotificationAction({ ...request, userId });
    } catch {
      console.warn("[push] notification action could not be completed");
    }
  };

  const deliver = (response: Notifications.NotificationResponse) => {
    const missedCall = missedCallActionFromResponse(response);
    const missedCallView = missedCallViewFromResponse(response);
    const genericAction = genericActionFromResponse(response);
    if (
      response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER &&
      !callActionFromResponse(response) &&
      !messageActionFromResponse(response) &&
      !friendActionFromResponse(response) &&
      !missedCall &&
      !missedCallView &&
      !genericAction
    ) {
      return;
    }
    const hint = routeHintFromNotification(response.notification);
    const now = Date.now();
    for (const [seen, at] of handledResponses) {
      if (now - at > HANDLED_RESPONSE_TTL_MS) handledResponses.delete(seen);
    }
    const key = [
      response.notification.request.identifier,
      response.notification.date,
      hint.messageId ?? hint.notificationId ?? hint.requestId ?? hint.callId ?? "",
      response.actionIdentifier,
      response.userText ?? "",
    ].join(":");
    if (handledResponses.has(key)) return;
    handledResponses.set(key, now);
    while (handledResponses.size > 200) {
      handledResponses.delete(handledResponses.keys().next().value!);
    }
    if (missedCall) hint.missedCallAction = missedCall;
    void Notifications.clearLastNotificationResponseAsync().catch(() => {});

    /* The generic Mark as read pill is a write with no destination: routing
       it through the tap handler would navigate to the very thing the user
       just cleared. It goes straight to the action router under the live
       session, exactly like the root layout dispatches message/friend pills,
       and the shade row retiring is the feedback. The router is imported
       lazily because it (through the friend/message handlers) imports this
       file for dismissal — a static import would be a require cycle. */
    if (genericAction === "read") {
      /* The router retires the shade row only once the read is confirmed —
         dismissing here first would hide a row that is still unread. */
      void dispatchRoutedAction({
        kind: "generic",
        action: "read",
        notificationId: hint.notificationId,
        deviceNotificationId: response.notification.request.identifier,
      });
      return;
    }

    /* A legacy friend-request push names the request, not a notification
       row, so the root layout's friend dispatch (keyed on notificationId)
       could only fail it. Resolve it through the router here, then still
       deliver the tap so the user lands on Friends and sees the settled
       state — with no friend action attached, so it is not dispatched twice. */
    const friendAction = friendActionFromResponse(response);
    if (friendAction && !hint.notificationId && hint.requestId) {
      void dispatchRoutedAction({ kind: "friend", action: friendAction, requestId: hint.requestId }).then(() => {
        handler(hint, null, null, undefined, null);
      });
      return;
    }

    /* Generic View (and missed-call View) fall through to here with no action
       attached: the tap handler's navigation IS the View destination. */
    handler(
      hint,
      callActionFromResponse(response),
      messageActionFromResponse(response),
      response.userText,
      friendAction
    );
  };

  try {
    const subscription = Notifications.addNotificationResponseReceivedListener(deliver);
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) deliver(response);
    }).catch((error) => console.warn("[push] cold-start response unavailable:", error));
    return () => subscription.remove();
  } catch (error) {
    console.warn("Notifications not available in Expo Go:", error);
    return () => {};
  }
}

/** Clears the app icon badge. Called when the notifications screen is opened. */
export async function clearBadge(): Promise<void> {
  try {
    await Notifications.setBadgeCountAsync(0);
  } catch {
    /* Unsupported on some Android launchers; not worth surfacing. */
  }
}

/**
 * Clears local notification state when push is switched off or the account
 * signs out. Response routing is owned by the root layout and cleans itself up
 * with React; it must stay attached while a signed-in user toggles the setting
 * off and back on, otherwise the next push tap would land nowhere.
 */
export function detachNotifications(): void {
  deactivatePushRecovery();
  /* Turning chat pushes off, or leaving the account, is a request to stop being
     interrupted. Clearing the badge alone left every already-presented alert
     sitting in the shade — for a signed-out device, that is the previous
     person's messages still readable on the lock screen. Removing them here is
     the same job `releaseDeviceSession` does at sign-out, made safe to call
     when the user simply stops wanting notifications. Nothing is marked read
     and nothing on the server changes: the rows are still in the inbox. */
  void (async () => {
    try {
      await Notifications.dismissAllNotificationsAsync();
    } catch {
      /* No tray, or nothing presented. */
    }
    try {
      await Notifications.clearLastNotificationResponseAsync();
    } catch {
      /* No stored tap to clear. */
    }
    await clearBadge();
  })();
}

/** The app's version, for the Settings screen's About row. */
export function appVersion(): string {
  return Constants.expoConfig?.version ?? "1.0.0";
}

