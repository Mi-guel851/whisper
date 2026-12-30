/**
 * The rules a notification action must pass before it touches the backend.
 *
 * Every identifier that arrives from a notification is untrusted: the tag, the
 * payload, the text the shade hands back. These checks decide whether a value is
 * even shaped like an id. They are never the authorization. The backend's row
 * policies and the ownership reads in `lib/messageNotificationActions.ts` and
 * `lib/friendNotificationActions.ts` decide what the signed-in user may touch.
 *
 * No imports: this file is tested directly (tests/notification-action-core.test.mjs).
 */

const ID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every Whisper row id is a UUID. Anything else is refused before a query runs. */
export function isRouteId(value: unknown): value is string {
  return typeof value === "string" && ID_SHAPE.test(value);
}

/** The longest reply a notification can send. The composer in the app is no looser. */
export const REPLY_MAX_LENGTH = 2000;

/** Control characters have no business in a chat message; line breaks are kept. */
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export type ReplyText =
  | { ok: true; text: string }
  | { ok: false; reason: "empty" | "too-long" };

export function normalizeReplyText(raw: unknown): ReplyText {
  if (typeof raw !== "string") return { ok: false, reason: "empty" };
  const text = raw.replace(CONTROL_CHARACTERS, "").trim();
  if (text.length === 0) return { ok: false, reason: "empty" };
  if (text.length > REPLY_MAX_LENGTH) return { ok: false, reason: "too-long" };
  return { ok: true, text };
}

/**
 * What the user is told after an action. `done` means the backend confirmed it;
 * `queued` means it is held safely and will be sent when the connection returns;
 * `failed` means it did not happen, and the message says what to do next.
 */
export type NotificationActionOutcome =
  | { status: "done"; message: string }
  | { status: "queued"; message: string }
  | { status: "failed"; message: string };

export const OFFLINE_MESSAGE = "You're offline. Nothing was changed; try again when you're connected.";
export const GONE_CONVERSATION_MESSAGE = "This chat is no longer available.";
export const GONE_REQUEST_MESSAGE = "This friend request is no longer available.";

/** The copy for a reply that the outbox could not complete. */
export function refusedReplyMessage(error: string): string {
  const reason = error.trim().replace(/[.!?]+$/, "");
  return `Your reply wasn't sent${reason ? ` (${reason})` : ""}. Open the chat to try again.`;
}

/* ---------------------------------------------------------------------------
 * Headless dispatch parsing
 * ------------------------------------------------------------------------ */

/**
 * The write actions that may run without opening the app. Reply is absent
 * on purpose: Android already has a dedicated headless reply service
 * (lib/backgroundNotificationReply.ts + plugins/notificationReplySources.js)
 * and routing it here too would double-send. Call accept/decline are absent
 * because answering needs the call UI/WebRTC session, and declining must go
 * through the live call state machine. View / Call back are navigation.
 */
export const HEADLESS_ACTION_IDS = {
  messageRead: "whisper-message-read",
  messageMute: "whisper-message-mute",
  missedCallRead: "whisper-missed-call-read",
  friendAccept: "whisper-friend-request-accept",
  friendDecline: "whisper-friend-request-decline",
  genericRead: "whisper-view-read",
} as const;

export type HeadlessNotificationAction =
  | { kind: "message"; action: "read" | "mute"; conversationId?: string; notificationId?: string }
  | { kind: "friend"; action: "accept" | "decline"; notificationId?: string; requestId?: string }
  | { kind: "generic"; action: "read"; notificationId?: string; deviceNotificationId?: string };

function stringField(record: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value) return value;
  }
  return undefined;
}

/**
 * Turns an untrusted background-task payload into a router request, or null
 * when it is not a headless write action. Accepts both shapes the platforms
 * deliver: an Expo NotificationResponse (`actionIdentifier` +
 * `notification.request.content.data`) and the raw task payload
 * (`actionIdentifier` + `data` / `data.dataString` JSON).
 *
 * This only shapes the request. Every id stays untrusted; the router and
 * handlers prove ownership against the signed-in session before writing.
 */
export function parseHeadlessNotificationAction(payload: unknown): HeadlessNotificationAction | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  const actionIdentifier = stringField(root, "actionIdentifier");
  if (!actionIdentifier) return null;

  const notification = (root.notification ?? {}) as Record<string, unknown>;
  const request = (notification.request ?? {}) as Record<string, unknown>;
  const content = (request.content ?? {}) as Record<string, unknown>;
  let data: Record<string, unknown> = {};
  if (content.data && typeof content.data === "object") data = content.data as Record<string, unknown>;
  else if (root.data && typeof root.data === "object") {
    data = { ...(root.data as Record<string, unknown>) };
    if (typeof data.dataString === "string") {
      try {
        const parsed: unknown = JSON.parse(data.dataString);
        if (parsed && typeof parsed === "object") data = { ...(parsed as Record<string, unknown>), ...data };
      } catch { /* Malformed dataString: ids stay absent, handlers refuse. */ }
    }
  }

  const deviceNotificationId = stringField(request, "identifier");
  const conversationId =
    stringField(data, "conversationId", "conversation_id") ??
    (deviceNotificationId?.startsWith("dm-") ? deviceNotificationId.slice(3) : undefined);
  const notificationId = stringField(data, "notificationId", "notification_id");
  const requestId = stringField(data, "requestId", "request_id", "friendRequestId");

  switch (actionIdentifier) {
    case HEADLESS_ACTION_IDS.messageRead:
    case HEADLESS_ACTION_IDS.missedCallRead:
      return { kind: "message", action: "read", conversationId, notificationId };
    case HEADLESS_ACTION_IDS.messageMute:
      return { kind: "message", action: "mute", conversationId, notificationId };
    case HEADLESS_ACTION_IDS.friendAccept:
      return { kind: "friend", action: "accept", notificationId, requestId };
    case HEADLESS_ACTION_IDS.friendDecline:
      return { kind: "friend", action: "decline", notificationId, requestId };
    case HEADLESS_ACTION_IDS.genericRead:
      return { kind: "generic", action: "read", notificationId, deviceNotificationId };
    default:
      return null;
  }
}
