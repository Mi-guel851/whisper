import { handleFriendNotificationAction, type FriendNotificationAction } from "./friendNotificationActions";
import { handleMessageNotificationAction, type MessageNotificationAction } from "./messageNotificationActions";
import { handleMissedCallAction } from "./missedCallActions";
import { isRouteId, type NotificationActionOutcome } from "./notificationActionCore";

/**
 * THE ONE PLACE A NOTIFICATION BUTTON BECOMES WORK.
 *
 * Every Reply, Mark as read, Mute, Accept, Decline and Call back from the shade
 * arrives here and nowhere else. (A missed call's "Mark as read" is the message
 * read path on purpose: one implementation of "read this conversation", not
 * two.) Screens never interpret a notification action themselves, so the rules
 * (validate, prove ownership, act once, report honestly) live in one place and
 * cannot drift between a cold start and a warm one.
 *
 * `userId` must be the session's CURRENT user at the moment the action runs. The
 * caller reads it from the live session, never from the notification, and the
 * queue of replies is keyed to the account that wrote them (see `lib/outbox.ts`).
 */
export type NotificationActionRequest =
  | {
      kind: "message";
      action: MessageNotificationAction;
      userId: string;
      conversationId?: string;
      messageId?: string;
      notificationId?: string;
      text?: string;
    }
  | {
      kind: "friend";
      action: FriendNotificationAction;
      userId: string;
      notificationId?: string;
    }
  | {
      kind: "missed_call";
      action: "call_back";
      userId: string;
      conversationId?: string;
      notificationId?: string;
    };

export function routeNotificationAction(request: NotificationActionRequest): Promise<NotificationActionOutcome> {
  if (!isRouteId(request.userId)) {
    return Promise.resolve({ status: "failed", message: "Sign in to Whisper to do that." });
  }
  if (request.kind === "message") {
    return handleMessageNotificationAction({
      action: request.action,
      conversationId: request.conversationId,
      messageId: request.messageId,
      notificationId: request.notificationId,
      text: request.text,
      userId: request.userId,
    });
  }
  if (request.kind === "friend") {
    return handleFriendNotificationAction({
      action: request.action,
      notificationId: request.notificationId,
      userId: request.userId,
    });
  }
  return handleMissedCallAction({
    action: request.action,
    conversationId: request.conversationId,
    notificationId: request.notificationId,
    userId: request.userId,
  });
}
