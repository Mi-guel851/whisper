import { acceptRequest, declineRequest } from "./friends";
import { handleFriendNotificationAction, type FriendNotificationAction } from "./friendNotificationActions";
import { handleMessageNotificationAction, type MessageNotificationAction } from "./messageNotificationActions";
import { handleMissedCallAction } from "./missedCallActions";
import { isOnline, isTransportError } from "./net";
import { markOwnedNotificationRead } from "./notifications";
import {
  GONE_REQUEST_MESSAGE,
  OFFLINE_MESSAGE,
  isRouteId,
  type NotificationActionOutcome,
} from "./notificationActionCore";
import { dismissDeviceNotification } from "./push";
import { supabase } from "./supabase";

/**
 * THE ONE PLACE A NOTIFICATION BUTTON BECOMES WORK.
 *
 * Every Reply, Mark as read, Mute, Accept, Decline, Call back and generic
 * View / Mark as read from the shade arrives here and nowhere else. (A missed
 * call's "Mark as read" is the message read path on purpose: one implementation
 * of "read this conversation", not two.) Screens never interpret a notification
 * action themselves, so the rules (validate, prove ownership, act once, report
 * honestly) live in one place and cannot drift between a cold start and a warm
 * one.
 *
 * `userId` must be the session's CURRENT user at the moment the action runs. The
 * caller reads it from the live session, never from the notification, and the
 * queue of replies is keyed to the account that wrote them (see `lib/outbox.ts`).
 *
 * THE GENERIC KIND. Whisper / feed / coins / verification / friend-accepted /
 * default alerts carry the `whisper-view` pills (View / Mark as read).
 * "Mark as read" is a write and lives here: it stamps the owned
 * `notifications` row via `markOwnedNotificationRead` and retires the shade
 * row. "View" is navigation, not a write, so it deliberately does NOT live
 * here beyond an acknowledgement — `lib/push.ts` delivers it through the same
 * handler a plain tap takes, so View and tap can never land in different
 * places. A caller that routes `view` here gets `done` and must still perform
 * the tap navigation itself.
 *
 * HEADLESS, HONESTLY. There is no background notification task registered in
 * this app, so read / mute / friend / generic-read actions keep
 * `opensAppToForeground: true` in `lib/push.ts`: flipping them to `false`
 * without a headless dispatcher would drop the action when the process is
 * killed instead of doing the work quietly. Implementing that dispatcher
 * (a TaskManager background-notification task that resolves the session and
 * calls this router) is the prerequisite for changing those flags.
 */
export type GenericNotificationAction = "view" | "read";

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
      /**
       * The legacy friend-request sender (`notify-friend-request`) only sends
       * when no `notifications` row exists yet, so its push cannot name a
       * notification id — it names the request instead. When only this is
       * present, the router resolves the owned row if one has since appeared,
       * and otherwise acts on the request directly (the accept RPC and the
       * decline delete are both recipient-and-pending scoped server-side).
       */
      requestId?: string;
    }
  | {
      kind: "missed_call";
      action: "call_back";
      userId: string;
      conversationId?: string;
      notificationId?: string;
    }
  | {
      kind: "generic";
      action: GenericNotificationAction;
      userId: string;
      notificationId?: string;
      /** The presented row's device identifier (its tag), when it differs. */
      deviceNotificationId?: string;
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
    return handleFriendAction(request);
  }
  if (request.kind === "generic") {
    return handleGenericAction(request);
  }
  return handleMissedCallAction({
    action: request.action,
    conversationId: request.conversationId,
    notificationId: request.notificationId,
    userId: request.userId,
  });
}

async function handleGenericAction(request: {
  action: GenericNotificationAction;
  userId: string;
  notificationId?: string;
  deviceNotificationId?: string;
}): Promise<NotificationActionOutcome> {
  if (request.action === "view") {
    /* Navigation is the tap handler's job (see the header). Nothing is marked
       read: a plain tap does not mark read either, and View must not quietly
       differ from the tap it mirrors. */
    return { status: "done", message: "Opening Whisper…" };
  }
  if (!isRouteId(request.notificationId)) {
    /* Some legacy senders (the Next.js send-push route) have no notification
       row to name. The shade row still retires on the press; claiming a
       server read we cannot perform would be a lie, so report it plainly. */
    return { status: "failed", message: "Open Whisper to mark that as read." };
  }
  try {
    await markOwnedNotificationRead(request.notificationId, request.userId);
  } catch (error) {
    if (isTransportError(error) || !isOnline()) return { status: "failed", message: OFFLINE_MESSAGE };
    return { status: "failed", message: "Couldn't mark that as read. Try again from Activity." };
  }
  await dismissDeviceNotification(request.notificationId);
  /* The presented row is identified by its tag (a post id for feed alerts),
     which is not always the notification row id. Retire both names. */
  if (request.deviceNotificationId && request.deviceNotificationId !== request.notificationId) {
    await dismissDeviceNotification(request.deviceNotificationId);
  }
  return { status: "done", message: "Marked as read." };
}

async function handleFriendAction(request: {
  action: FriendNotificationAction;
  userId: string;
  notificationId?: string;
  requestId?: string;
}): Promise<NotificationActionOutcome> {
  if (isRouteId(request.notificationId)) {
    return handleFriendNotificationAction({
      action: request.action,
      notificationId: request.notificationId,
      userId: request.userId,
    });
  }
  if (!isRouteId(request.requestId)) {
    return { status: "failed", message: GONE_REQUEST_MESSAGE };
  }
  const { action, requestId, userId } = request;
  try {
    /* The row may exist by tap time even though the legacy sender could not
       name it at send time. Prefer the one proven path when it does. */
    const { data, error } = await supabase
      .from("notifications")
      .select("id")
      .eq("user_id", userId)
      .eq("type", "friend_request")
      .eq("source_id", requestId)
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    const notificationId = (data as { id?: string } | null)?.id;
    if (isRouteId(notificationId)) {
      return handleFriendNotificationAction({ action, notificationId, userId });
    }

    /* No row: act on the request itself. The state read is scoped to this
       user as receiver, the accept RPC is recipient-only and pending-only,
       and the decline delete filters receiver + pending — the payload's
       request id is a pointer, never the authorization. */
    const { data: requestRow, error: requestError } = await supabase
      .from("friend_requests")
      .select("status")
      .eq("id", requestId)
      .eq("receiver_id", userId)
      .maybeSingle();
    if (requestError) throw requestError;
    const status = (requestRow as { status?: string } | null)?.status;
    if (status !== "pending") {
      await dismissDeviceNotification(requestId);
      if (status === "accepted") return { status: "done", message: "You're already friends." };
      return { status: "failed", message: GONE_REQUEST_MESSAGE };
    }

    if (action === "accept") {
      const result = await acceptRequest(userId, requestId);
      if (!result.ok) {
        if (result.gone) {
          await dismissDeviceNotification(requestId);
          return { status: "failed", message: GONE_REQUEST_MESSAGE };
        }
        return { status: "failed", message: result.error ?? "Couldn't accept that request. Try again from Friends." };
      }
      await dismissDeviceNotification(requestId);
      return { status: "done", message: "You're friends now." };
    }

    const result = await declineRequest(userId, requestId);
    if (!result.ok) {
      return { status: "failed", message: result.error ?? "Couldn't decline that request. Try again from Friends." };
    }
    await dismissDeviceNotification(requestId);
    return { status: "done", message: "Request declined." };
  } catch (error) {
    if (isTransportError(error) || !isOnline()) return { status: "failed", message: OFFLINE_MESSAGE };
    return { status: "failed", message: "Couldn't update that request. Try again from Friends." };
  }
}
