import { acceptRequest, declineRequest } from "./friends";
import { isOnline, isTransportError } from "./net";
import { markOwnedNotificationRead } from "./notifications";
import { dismissDeviceNotification } from "./push";
import { supabase } from "./supabase";
import {
  GONE_REQUEST_MESSAGE,
  OFFLINE_MESSAGE,
  isRouteId,
  type NotificationActionOutcome,
} from "./notificationActionCore";

export type FriendNotificationAction = "accept" | "decline";

/**
 * Accept or decline a friend request from its notification.
 *
 * The notification id from the payload is only a pointer. The request it points
 * at is read through the signed-in user's own notification row, which must be a
 * `friend_request` alert that names a request. Then the request itself must still
 * be pending and addressed to this user, or the action reports that it is gone.
 * Nothing here trusts the payload to name a sender or a request.
 */
export async function handleFriendNotificationAction(input: {
  action: FriendNotificationAction;
  notificationId?: string;
  userId: string;
}): Promise<NotificationActionOutcome> {
  const { action, notificationId, userId } = input;
  if (!isRouteId(userId) || !isRouteId(notificationId)) {
    return { status: "failed", message: GONE_REQUEST_MESSAGE };
  }

  try {
    const requestId = await requestIdFromNotification(notificationId, userId);
    if (!requestId) {
      await settleNotification(notificationId, userId);
      return { status: "failed", message: GONE_REQUEST_MESSAGE };
    }

    const state = await requestState(requestId, userId);
    if (state !== "pending") {
      await settleNotification(notificationId, userId);
      if (state === "accepted") return { status: "done", message: "You're already friends." };
      return { status: "failed", message: GONE_REQUEST_MESSAGE };
    }

    if (action === "accept") {
      const result = await acceptRequest(userId, requestId);
      if (!result.ok) {
        if (result.gone) {
          await settleNotification(notificationId, userId);
          return { status: "failed", message: GONE_REQUEST_MESSAGE };
        }
        return { status: "failed", message: result.error ?? "Couldn't accept that request. Try again from Friends." };
      }
      await settleNotification(notificationId, userId);
      return { status: "done", message: "You're friends now." };
    }

    const result = await declineRequest(userId, requestId);
    if (!result.ok) {
      return { status: "failed", message: result.error ?? "Couldn't decline that request. Try again from Friends." };
    }
    await settleNotification(notificationId, userId);
    return { status: "done", message: "Request declined." };
  } catch (error) {
    if (isTransportError(error) || !isOnline()) return { status: "failed", message: OFFLINE_MESSAGE };
    return { status: "failed", message: "Couldn't update that request. Try again from Friends." };
  }
}

async function requestIdFromNotification(notificationId: string, userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("notifications")
    .select("type,source_id")
    .eq("id", notificationId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  const row = data as { type?: string | null; source_id?: string | null } | null;
  if (!row || row.type !== "friend_request" || !isRouteId(row.source_id)) return null;
  return row.source_id;
}

/** The request's status as the receiver can see it. Anything but `pending` is final. */
async function requestState(requestId: string, userId: string): Promise<"pending" | "accepted" | "gone"> {
  const { data, error } = await supabase
    .from("friend_requests")
    .select("status")
    .eq("id", requestId)
    .eq("receiver_id", userId)
    .maybeSingle();
  if (error) throw error;
  const status = (data as { status?: string } | null)?.status;
  if (status === "pending") return "pending";
  if (status === "accepted") return "accepted";
  return "gone";
}

/** Once the request is settled either way, its alert is read and off the shade. */
async function settleNotification(notificationId: string, userId: string): Promise<void> {
  try {
    await markOwnedNotificationRead(notificationId, userId);
  } catch {
    /* The alert stays unread; the next launch's badge refresh reconciles it. */
  }
  await dismissDeviceNotification(notificationId);
}
