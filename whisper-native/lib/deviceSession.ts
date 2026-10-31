import * as Notifications from "expo-notifications";

import { takePendingRing } from "./calls/pendingRing";
import { setNotificationsSignedIn } from "./notificationPolicy";
import { setIntentOwner } from "./intentQueue";
import { kickOutbox, setOutboxAccount } from "./outbox";
import { clearBadge } from "./push";
import {
  activatePushTokenOwner,
  clearStoredPushToken,
  deactivatePushTokenOwner,
  readStoredPushToken,
  serializePushTokenMutation,
} from "./pushToken";
import { supabase } from "./supabase";
import { removeFeedHistory } from "./feedOfflineStore";
import { typingManager } from "./typing";
import { clearMessageReceipts } from "./messageReceipts";

/**
 * The device's side of a sign-in and a sign-out.
 *
 * WHY THIS IS ITS OWN MODULE
 *
 * Notifications, queued messages, the stashed call ring and the device's push
 * token all belong to whoever was signed in. A sign-out that forgets any one of
 * them hands the next person on the phone the previous person's alerts, or lets
 * the previous account's queue send under a new session. Keeping the whole
 * boundary in one place makes that a single thing to audit.
 */

/*
 * Every device-session transition runs in the order it was requested. A sign-in
 * that raced a sign-out must not leave the presentation gate open for the account
 * that just left, and an account switch must release the old account before the
 * new one is entered. Two independent async steps could interleave and do neither.
 */
let transitions: Promise<void> = Promise.resolve();

function inOrder(task: () => Promise<void>): Promise<void> {
  const next = transitions.then(task, task);
  transitions = next.catch(() => {});
  return next;
}

/** A user is now signed in on this device. Pushes may be shown, and this account's queue may send. */
export function enterDeviceSession(userId: string): Promise<void> {
  activatePushTokenOwner(userId);
  return inOrder(async () => {
    setOutboxAccount(userId);
    setIntentOwner(userId);
    kickOutbox();
    await setNotificationsSignedIn(true);
  });
}

/**
 * The device is leaving `userId`'s account.
 *
 * Order matters, and each step is independent of the ones before it succeeding:
 *
 *   1. Stop presenting pushes and stop sending the queue. Done first, so nothing
 *      arriving during the rest of the sign-out is shown for the account leaving.
 *   2. Revoke this device's push token for that account. This needs the session,
 *      so it must run before the auth session is cleared. Offline, it cannot
 *      succeed; the native gate in step 1 then holds the device quiet until the
 *      next sign-in re-registers the token to whoever signs in.
 *   3. Remove what is on screen and what is stashed: presented notifications, the
 *      last tap response, a call ring waiting to be shown, the app badge.
 *
 * Queued messages are not deleted. They belong to the account that wrote them,
 * are kept on the device, and are sent only when that account is signed in again.
 */
export function releaseDeviceSession(userId: string | null, options: { revokeToken: boolean }): Promise<void> {
  // Cancel queued refreshes immediately, even if an earlier transition is busy.
  // An old account's late release must not touch the active account's token/tray.
  if (!deactivatePushTokenOwner(userId)) return Promise.resolve();
  const gated = inOrder(async () => {
    setOutboxAccount(null);
    setIntentOwner(null);
    clearMessageReceipts();
    typingManager.clearOwner(userId);
    if (userId) removeFeedHistory(userId);
    try {
      await setNotificationsSignedIn(false);
    } catch {
      /* The policy write logs its own failure; sign-out continues regardless. */
    }
  });

  // Reserve this position synchronously. A later account's registration cannot
  // overtake revocation/clearing, even if an old registration is still in flight.
  const tokenReleased = serializePushTokenMutation(async () => {
    await gated;
    if (userId && options.revokeToken) {
      try {
        const token = await readStoredPushToken();
        if (token) {
          const { error } = await supabase
            .from("device_tokens")
            .delete()
            .eq("fcm_token", token)
            .eq("user_id", userId);
          if (error) console.warn("[push] could not revoke this device's token");
        }
      } catch {
        // Never log the token or an error that might contain the request body.
        console.warn("[push] could not revoke this device's token");
      }
    }
    await clearStoredPushToken();
  });

  return inOrder(async () => {
    await tokenReleased;
    try {
      await Notifications.dismissAllNotificationsAsync();
    } catch {
      /* Nothing presented, or a platform without a tray. */
    }
    try {
      await Notifications.clearLastNotificationResponseAsync();
    } catch {
      /* No stored tap to clear. */
    }
    await takePendingRing().catch(() => null);
    await clearBadge();
  });
}

