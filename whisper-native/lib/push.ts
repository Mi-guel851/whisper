import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { MISSING_FUNCTION_CODES } from "./coins";
import { authRequest, supabase } from "./supabase";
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

/** Foreground presentation: show the banner rather than swallowing the push. */
try {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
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
 * without opening the app.
 *
 * THE BINDING IS `data.categoryId`. Android's builder reads the category from
 * the *content*, and for a remote push that content is built from the FCM data
 * bundle — `NotificationData.categoryId` is literally `data["categoryId"]`.
 * The server therefore stamps `categoryId` on every Android alert, alongside
 * the older `categoryIdentifier` key the Capacitor renderer was written
 * against (`FCMMessagingService.java`). A payload that carries only
 * `categoryIdentifier` renders with no buttons at all — which is exactly the
 * bug these constants were reconciled for, so keep them equal to
 * `MESSAGE_CATEGORY_ID` / `CALL_CATEGORY_ID` in
 * `supabase/functions/_shared/pushPayload.ts`.
 *
 * Registration happens once, at module load, before any push can be handled;
 * the identifiers are stable across releases so a category registered by an
 * older build still binds.
 */
export const CALL_CATEGORY_ID = "whisper-call";

export const MESSAGE_CATEGORY_ID = "whisper-message";

/** Both ids, for the guard that keeps the server's contract in step. */
export const NOTIFICATION_CATEGORY_IDS = [MESSAGE_CATEGORY_ID, CALL_CATEGORY_ID] as const;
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
    options: { opensAppToForeground: true },
  },
  { identifier: MESSAGE_ACTIONS.read, buttonTitle: "Mark as read", options: { opensAppToForeground: true } },
  { identifier: MESSAGE_ACTIONS.mute, buttonTitle: "Mute 8h", options: { opensAppToForeground: true } },
]).catch((error) => console.warn("[push] message category unavailable:", error));

export function messageActionFromResponse(response: Notifications.NotificationResponse): MessageNotificationAction | null {
  if (response.actionIdentifier === MESSAGE_ACTIONS.reply) return "reply";
  if (response.actionIdentifier === MESSAGE_ACTIONS.read) return "read";
  if (response.actionIdentifier === MESSAGE_ACTIONS.mute) return "mute";
  return null;
}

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

export type PushRouteHint = {
  conversationId?: string;
  messageId?: string;
  notificationId?: string;
  postId?: string;
  type?: string;
  route?: string;
  /** Call pushes carry the caller's identity for the ring overlay. */
  callerId?: string;
  callId?: string;
  callerName?: string | null;
  callerAvatar?: string | null;
};

/**
 * Registers this device for push, if the user has not turned pushes off.
 *
 * Returns the token that was sent to the server, or null when nothing was
 * registered — permission denied, a simulator, or the profile switch off. All
 * three are normal, so a null is not logged as an error.
 */
export async function registerForPushNotifications(userId: string): Promise<string | null> {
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
      /* FCM names the channel in its payload. Android will not reliably show a
         notification whose channel has never been created, so keep every
         server-side channel alive here rather than only creating `default`.
         Channel ids intentionally mirror the web/API and edge-function senders:
         a user can then mute feeds without muting calls or messages. */
      const channels = [
        { id: "general_chime_v1", name: "General", importance: Notifications.AndroidImportance.DEFAULT },
        { id: "whispers_chime_v1", name: "Whispers", importance: Notifications.AndroidImportance.HIGH },
        { id: "messages_chime_v1", name: "Messages", importance: Notifications.AndroidImportance.HIGH },
        { id: "friend_requests_chime_v1", name: "Friend requests", importance: Notifications.AndroidImportance.DEFAULT },
        { id: "feed_chime_v1", name: "Feed activity", importance: Notifications.AndroidImportance.DEFAULT },
        { id: "coins_chime_v1", name: "Coin activity", importance: Notifications.AndroidImportance.DEFAULT },
        { id: "calls_chime_v1", name: "Calls", importance: Notifications.AndroidImportance.MAX },
      ] as const;

      await Promise.all(
        channels.map(({ id, name, importance }) =>
          Notifications.setNotificationChannelAsync(id, {
            name,
            importance,
            vibrationPattern: [0, 250, 250, 250],
            sound: "whisper_chime.wav",
            lightColor: COLORS.cyan,
            lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
          })
        )
      );
    }

    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;

    if (status !== "granted") {
      const requested = await Notifications.requestPermissionsAsync();
      status = requested.status;
    }

    if (status !== "granted") return null;

  /* `getDevicePushTokenAsync` returns the raw FCM/APNs token the server's
     senders expect. `getExpoPushTokenAsync` would return an Expo relay token,
     which the Edge Functions cannot use — they post straight to FCM. */
    const token = await Notifications.getDevicePushTokenAsync();
    const value = token.data;

    if (typeof value !== "string" || !value) return null;

    await saveDeviceToken(value, Platform.OS === "ios" ? "ios" : "android");
    return value;
  } catch (error) {
    console.warn("Notifications not available in Expo Go:", error);
    return null;
  }
}

/** Stores the token, preferring the definer RPC over a direct upsert. */
export async function saveDeviceToken(fcmToken: string, platform: "ios" | "android"): Promise<void> {
  const v2 = await supabase.rpc("register_device_token_v2", {
    p_fcm_token: fcmToken,
    p_platform: platform,
    p_client_kind: "expo",
  });
  if (!v2.error) return;
  if (!MISSING_FUNCTION_CODES.has(v2.error.code ?? "")) {
    console.warn("[push] token registration failed:", v2.error.message);
    return;
  }

  // Deployments that have not applied the client-kind migration still use the
  // original secure token-registration RPC and keep ordinary FCM delivery.
  const legacy = await supabase.rpc("register_device_token", {
    p_fcm_token: fcmToken,
    p_platform: platform,
  });
  if (!legacy.error) return;
  if (!MISSING_FUNCTION_CODES.has(legacy.error.code ?? "")) {
    console.warn("[push] legacy token registration failed:", legacy.error.message);
    return;
  }

  let userId: string | undefined;
  try {
    const {
      data: { session },
    } = await authRequest("getSession", () => supabase.auth.getSession());
    userId = session?.user?.id;
  } catch (error) {
    console.warn("[push] cannot read the session for token fallback:", error);
    return;
  }
  if (!userId) return;

  const { error: upsertError } = await supabase
    .from("device_tokens")
    .upsert({ user_id: userId, fcm_token: fcmToken, platform }, { onConflict: "fcm_token" });

  if (upsertError) {
    console.warn("[push] token registration failed on all paths:", upsertError.message);
  }
}

/** The payload a push carries, as the notification data blob. */
/** Which button, if any, the user pressed on a call notification. */
export function callActionFromResponse(response: Notifications.NotificationResponse): CallAction | null {
  const action = response.actionIdentifier;
  if (action === CALL_ACTIONS.accept) return "accept";
  if (action === CALL_ACTIONS.decline) return "decline";
  return null;
}

export function routeHintFromNotification(notification: Notifications.Notification): PushRouteHint {
  const data = (notification.request.content.data ?? {}) as Record<string, unknown>;

  return {
    conversationId: typeof data.conversationId === "string"
      ? data.conversationId
      : typeof data.conversation_id === "string"
        ? data.conversation_id
        : undefined,
    messageId: typeof data.messageId === "string" ? data.messageId : typeof data.message_id === "string" ? data.message_id : undefined,
    notificationId: typeof data.notificationId === "string" ? data.notificationId : undefined,
    postId: typeof data.postId === "string"
      ? data.postId
      : typeof data.post_id === "string"
        ? data.post_id
        : undefined,
    type: typeof data.type === "string" ? data.type : undefined,
    route: typeof data.route === "string" ? data.route : undefined,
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
 * The tap handler, wired once at the root.
 *
 * Returns an unsubscribe function. `getLastNotificationResponseAsync` covers the
 * cold start: a tap that launched the app has already happened by the time this
 * runs, so the listener alone would miss it and the user would land on the feed
 * having just tapped an alert about a chat.
 */
const handledResponses = new Set<string>();

export function handleNotificationResponse(
  handler: (hint: PushRouteHint, action: CallAction | null, messageAction: MessageNotificationAction | null, userText?: string) => void
): () => void {
  const deliver = (response: Notifications.NotificationResponse) => {
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER &&
        !callActionFromResponse(response) && !messageActionFromResponse(response)) return;
    const key = `${response.notification.request.identifier}:${response.actionIdentifier}:${response.userText ?? ""}`;
    if (handledResponses.has(key)) return;
    handledResponses.add(key);
    if (handledResponses.size > 200) handledResponses.clear();
    handler(routeHintFromNotification(response.notification), callActionFromResponse(response), messageActionFromResponse(response), response.userText);
    void Notifications.clearLastNotificationResponseAsync().catch(() => {});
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
  void clearBadge();
}

/** The app's version, for the Settings screen's About row. */
export function appVersion(): string {
  return Constants.expoConfig?.version ?? "1.0.0";
}
