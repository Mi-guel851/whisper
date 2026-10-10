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
