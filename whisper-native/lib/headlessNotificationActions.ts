import { Platform } from "react-native";

import { parseHeadlessNotificationAction } from "./notificationActionCore";

/**
 * Headless notification-action dispatcher (Android).
 *
 * WHAT IT DOES
 * Mark as read / Mute / friend Accept / Decline / generic Mark as read used
 * to open the app (`opensAppToForeground: true`) because nothing could run
 * them with the process killed. This registers an expo-task-manager task
 * with expo-notifications (`Notifications.registerTaskAsync`), which on
 * Android runs in response to a notification action tap while the app is
 * backgrounded or terminated. The task resolves the signed-in session the
 * same way the headless reply does (stored session + live getSession) and
 * hands the parsed action to the one router
 * (lib/notificationActionRouter.ts), so ownership proofs and write paths
 * are identical to the foreground pills.
 *
 * PLATFORM HONESTY
 *   * Android: action taps reach this task. `lib/push.ts` therefore sets
 *     `opensAppToForeground: false` for these write pills on Android only.
 *   * iOS: expo-notifications' background task runs on silent-push receipt,
 *     NOT on action taps (documented platform limit). iOS pills keep
 *     `opensAppToForeground: true`. Making iOS truly headless needs a
 *     native UNUserNotificationCenter delegate path that runs the action
 *     without launching the UI — flagged native-required, next binary.
 *   * Reply: already headless on Android via its dedicated service; this
 *     dispatcher deliberately ignores it (see notificationActionCore).
 *   * Call accept/decline, View, Call back: navigation/session work, keep
 *     opening the app on both platforms.
 *
 * SAFETY
 *   * Imported from index.js before the router entry, so defineTask runs at
 *     bundle evaluation in headless launches too.
 *   * Lazy native requires + try/catch, mirroring lib/backgroundSync.ts: an
 *     older binary without the modules simply never registers, and the
 *     foreground pill path is unaffected. (If registration itself fails,
 *     Android write pills with opensAppToForeground:false could be dropped
 *     by the OS — device verification on the current binary is a release
 *     gate, recorded in docs/known-gaps-next-phase.md.)
 *   * No session -> no action. The payload never names the user; ids are
 *     untrusted pointers the router proves ownership for.
 *   * Bounded: one action per task run, no sync, no navigation.
 */

export const HEADLESS_NOTIFICATION_TASK = "whisper-notification-actions";

type TaskManagerModule = {
  defineTask: (
    taskName: string,
    executor: (body: { data?: unknown; error?: unknown }) => Promise<unknown>
  ) => void;
};
type NotificationsModule = {
  registerTaskAsync: (taskName: string) => Promise<unknown>;
  BackgroundNotificationTaskResult?: { NewData: unknown; NoData: unknown; Failed: unknown };
};

let registered = false;

export async function dispatchHeadlessNotificationAction(payload: unknown): Promise<boolean> {
  const action = parseHeadlessNotificationAction(payload);
  if (!action) return false;

  /* Required lazily: this module is evaluated in every headless launch,
     and the router graph (friends, outbox, push) should only load when an
     action actually arrives. */
  const { readStoredSession } = require("./sessionRestore") as typeof import("./sessionRestore");
  const { authRequest, supabase } = require("./supabase") as typeof import("./supabase");

  const stored = await readStoredSession().catch(() => null);
  let userId: string | undefined;
  try {
    const { data } = await authRequest("headlessNotificationAction.getSession", () =>
      supabase.auth.getSession()
    );
    userId = data.session?.user?.id ?? stored?.user?.id;
  } catch {
    userId = stored?.user?.id;
  }
  if (!userId) return false;

  const { setLocalAccount, localAccount } =
    require("./localFirst/account") as typeof import("./localFirst/account");
  setLocalAccount(userId);
  if (localAccount() !== userId) return false;

  const { routeNotificationAction } =
    require("./notificationActionRouter") as typeof import("./notificationActionRouter");
  const outcome = await routeNotificationAction({ ...action, userId });
  return outcome.status === "done" || outcome.status === "queued";
}

try {
  if (Platform.OS === "android") {
    const taskManager = require("expo-task-manager") as TaskManagerModule;
    const notifications = require("expo-notifications") as NotificationsModule;
    taskManager.defineTask(HEADLESS_NOTIFICATION_TASK, async ({ data, error }) => {
      const result = notifications.BackgroundNotificationTaskResult;
      if (error) return result?.Failed ?? 2;
      try {
        const acted = await dispatchHeadlessNotificationAction(data);
        return acted ? (result?.NewData ?? 0) : (result?.NoData ?? 1);
      } catch {
        return result?.Failed ?? 2;
      }
    });
    void notifications
      .registerTaskAsync(HEADLESS_NOTIFICATION_TASK)
      .then(() => {
        registered = true;
      })
      .catch(() => {
        registered = false;
      });
  }
} catch {
  /* No background-task support in this binary: foreground pills remain. */
  registered = false;
}

export function isHeadlessNotificationDispatcherRegistered(): boolean {
  return registered;
}
