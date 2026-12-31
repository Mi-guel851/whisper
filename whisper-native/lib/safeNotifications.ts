import { isRunningInExpoGo, PermissionStatus } from "expo";
import type { EventSubscription } from "expo-modules-core";
import { Platform } from "react-native";

/* Pure type/enum sub-modules inside expo-notifications: none of these import a
   native module or call `warnOfExpoGoPushUsage()`, and importing by relative
   path avoids recursing through the Babel module-resolver alias. */
import {
  AndroidAudioContentType,
  AndroidAudioUsage,
  AndroidImportance,
  AndroidNotificationVisibility,
} from "../node_modules/expo-notifications/build/NotificationChannelManager.types";
import {
  AndroidNotificationPriority,
  SchedulableTriggerInputTypes,
} from "../node_modules/expo-notifications/build/Notifications.types";
import {
  IosAlertStyle,
  IosAllowsPreviews,
  IosAuthorizationStatus,
} from "../node_modules/expo-notifications/build/NotificationPermissions.types";
import type * as NotificationsApi from "../node_modules/expo-notifications/build/index";

/**
 * Safe `expo-notifications` boundary for Expo Go previews and native builds.
 *
 * WHY THIS SHIM EXISTS
 *
 * Starting in SDK 53, `expo-notifications`'s package root evaluates
 * `DevicePushTokenAutoRegistration.fx` -> `TokenEmitter` ->
 * `warnOfExpoGoPushUsage()` at top-level ES module load time, which throws
 * synchronously on Android whenever `isRunningInExpoGo()` is true — BEFORE any
 * caller `try/catch` block can execute. Because Expo Router evaluates every
 * route in `app/` on startup, a static `import * as Notifications from
 * "expo-notifications"` anywhere in the route graph crashed all auth/tab
 * routes and surfaced `Cannot read property 'ErrorBoundary' of undefined`.
 *
 * HOW IT BEHAVES
 *
 *  - Custom development builds & production APKs/IPAs (`!inExpoGo()`):
 *    delegates 100% of calls and exports straight to the real
 *    `expo-notifications` package with zero behavioural change.
 *  - Expo Go (`inExpoGo()`):
 *    never evaluates `DevicePushTokenAutoRegistration.fx`, `TokenEmitter`,
 *    `getDevicePushTokenAsync`, or `topicSubscription` on Android. Local
 *    notification sub-modules (channels, categories, permissions, scheduled
 *    local test alerts, foreground handler, badge, dismiss) still resolve
 *    lazily inside `try/catch` when their native modules exist in Expo Go, and
 *    remote push token APIs return safe no-ops instead of crashing previews.
 */

export {
  AndroidAudioContentType,
  AndroidAudioUsage,
  AndroidImportance,
  AndroidNotificationPriority,
  AndroidNotificationVisibility,
  IosAlertStyle,
  IosAllowsPreviews,
  IosAuthorizationStatus,
  PermissionStatus,
  SchedulableTriggerInputTypes,
};

export type * from "../node_modules/expo-notifications/build/index";

export const DEFAULT_ACTION_IDENTIFIER = "expo.modules.notifications.actions.DEFAULT";

/* Must match expo-notifications' real enum (BackgroundNotificationTasks):
   NewData=0, NoData=1, Failed=2. The headless dispatcher returns these to
   the OS; wrong values misreport every background action. */
export const BackgroundNotificationTaskResult = {
  NewData: 0,
  NoData: 1,
  Failed: 2,
} as const;

const NOOP_SUBSCRIPTION: EventSubscription = {
  remove: () => {},
};

const DENIED_PERMISSION: NotificationsApi.NotificationPermissionsStatus = {
  status: PermissionStatus.UNDETERMINED,
  expires: "never",
  granted: false,
  canAskAgain: false,
};

function safeLoad<T>(loader: () => T): T | null {
  try {
    return loader();
  } catch {
    return null;
  }
}

export function isExpoGoRuntime(): boolean {
  try {
    return Boolean(isRunningInExpoGo());
  } catch {
    return false;
  }
}

let cachedFullModule: typeof NotificationsApi | null | undefined;

function fullModule(): typeof NotificationsApi | null {
  if (isExpoGoRuntime()) return null;
  if (cachedFullModule !== undefined) return cachedFullModule;
  cachedFullModule = safeLoad(
    () => require("../node_modules/expo-notifications/build/index") as typeof NotificationsApi
  );
  return cachedFullModule;
}

export function setNotificationHandler(
  handler: NotificationsApi.NotificationHandler | null
): void {
  const full = fullModule();
  if (full) {
    full.setNotificationHandler(handler);
    return;
  }
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/NotificationsHandler") as {
        setNotificationHandler: typeof NotificationsApi.setNotificationHandler;
      }
  );
  try {
    mod?.setNotificationHandler(handler);
  } catch {
    /* Native handler module absent in this host. */
  }
}

export async function getPermissionsAsync(): Promise<NotificationsApi.NotificationPermissionsStatus> {
  const full = fullModule();
  if (full) return await full.getPermissionsAsync();
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/NotificationPermissions") as {
        getPermissionsAsync: typeof NotificationsApi.getPermissionsAsync;
      }
  );
  try {
    if (mod?.getPermissionsAsync) return await mod.getPermissionsAsync();
  } catch {}
  return DENIED_PERMISSION;
}

export async function requestPermissionsAsync(
  permissions?: NotificationsApi.NotificationPermissionsRequest
): Promise<NotificationsApi.NotificationPermissionsStatus> {
  const full = fullModule();
  if (full) return await full.requestPermissionsAsync(permissions);
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/NotificationPermissions") as {
        requestPermissionsAsync: typeof NotificationsApi.requestPermissionsAsync;
      }
  );
  try {
    if (mod?.requestPermissionsAsync) return await mod.requestPermissionsAsync(permissions);
  } catch {}
  return DENIED_PERMISSION;
}

export async function getDevicePushTokenAsync(): Promise<NotificationsApi.DevicePushToken> {
  const full = fullModule();
  if (full) return await full.getDevicePushTokenAsync();
  /* Remote push notifications were removed from Android Expo Go in SDK 53+.
     Returning an empty token lets `registerForPushNotifications` exit quietly
     without throwing a redbox in Expo Go. */
  if (Platform.OS === "ios") {
    const mod = safeLoad(
      () =>
        require("../node_modules/expo-notifications/build/getDevicePushTokenAsync") as {
          getDevicePushTokenAsync: typeof NotificationsApi.getDevicePushTokenAsync;
        }
    );
    try {
      if (mod?.getDevicePushTokenAsync) return await mod.getDevicePushTokenAsync();
    } catch {}
  }
  return { type: Platform.OS === "ios" ? "ios" : "android", data: "" } as NotificationsApi.DevicePushToken;
}

export async function getExpoPushTokenAsync(
  options?: NotificationsApi.ExpoPushTokenOptions
): Promise<NotificationsApi.ExpoPushToken> {
  const full = fullModule();
  if (full) return await full.getExpoPushTokenAsync(options);
  return { type: "expo", data: "" };
}

export function addPushTokenListener(
  listener: NotificationsApi.PushTokenListener
): EventSubscription {
  const full = fullModule();
  if (full) return full.addPushTokenListener(listener);
  return NOOP_SUBSCRIPTION;
}

export async function unregisterForNotificationsAsync(): Promise<void> {
  const full = fullModule();
  if (full) {
    await full.unregisterForNotificationsAsync();
  }
}

export async function subscribeToTopicAsync(topic: string): Promise<void> {
  const full = fullModule();
  if (full) await full.subscribeToTopicAsync(topic);
}

export async function unsubscribeFromTopicAsync(topic: string): Promise<void> {
  const full = fullModule();
  if (full) await full.unsubscribeFromTopicAsync(topic);
}

export async function setNotificationChannelAsync(
  channelId: string,
  channel: NotificationsApi.NotificationChannelInput
): Promise<NotificationsApi.NotificationChannel | null> {
  const full = fullModule();
  if (full) return await full.setNotificationChannelAsync(channelId, channel);
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/setNotificationChannelAsync") as {
        setNotificationChannelAsync: typeof NotificationsApi.setNotificationChannelAsync;
      }
  );
  try {
    if (mod?.setNotificationChannelAsync) return await mod.setNotificationChannelAsync(channelId, channel);
  } catch {}
  return null;
}

export async function getNotificationChannelAsync(
  channelId: string
): Promise<NotificationsApi.NotificationChannel | null> {
  const full = fullModule();
  if (full) return await full.getNotificationChannelAsync(channelId);
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/getNotificationChannelAsync") as {
        getNotificationChannelAsync: typeof NotificationsApi.getNotificationChannelAsync;
      }
  );
  try {
    if (mod?.getNotificationChannelAsync) return await mod.getNotificationChannelAsync(channelId);
  } catch {}
  return null;
}

export async function getNotificationChannelsAsync(): Promise<NotificationsApi.NotificationChannel[]> {
  const full = fullModule();
  if (full) return await full.getNotificationChannelsAsync();
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/getNotificationChannelsAsync") as {
        getNotificationChannelsAsync: typeof NotificationsApi.getNotificationChannelsAsync;
      }
  );
  try {
    if (mod?.getNotificationChannelsAsync) return await mod.getNotificationChannelsAsync();
  } catch {}
  return [];
}

export async function deleteNotificationChannelAsync(channelId: string): Promise<void> {
  const full = fullModule();
  if (full) {
    await full.deleteNotificationChannelAsync(channelId);
    return;
  }
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/deleteNotificationChannelAsync") as {
        deleteNotificationChannelAsync: typeof NotificationsApi.deleteNotificationChannelAsync;
      }
  );
  try {
    await mod?.deleteNotificationChannelAsync(channelId);
  } catch {}
}

export async function setNotificationCategoryAsync(
  identifier: string,
  actions: Parameters<typeof NotificationsApi.setNotificationCategoryAsync>[1],
  options?: Parameters<typeof NotificationsApi.setNotificationCategoryAsync>[2]
): Promise<NotificationsApi.NotificationCategory> {
  const full = fullModule();
  if (full) return await full.setNotificationCategoryAsync(identifier, actions, options);
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/setNotificationCategoryAsync") as {
        setNotificationCategoryAsync: typeof NotificationsApi.setNotificationCategoryAsync;
      }
  );
  try {
    if (mod?.setNotificationCategoryAsync) {
      return await mod.setNotificationCategoryAsync(identifier, actions, options);
    }
  } catch {}
  return { identifier, actions, options: options ?? {} };
}

export async function getNotificationCategoriesAsync(): Promise<NotificationsApi.NotificationCategory[]> {
  const full = fullModule();
  if (full) return await full.getNotificationCategoriesAsync();
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/getNotificationCategoriesAsync") as {
        getNotificationCategoriesAsync: typeof NotificationsApi.getNotificationCategoriesAsync;
      }
  );
  try {
    if (mod?.getNotificationCategoriesAsync) return await mod.getNotificationCategoriesAsync();
  } catch {}
  return [];
}

export async function deleteNotificationCategoryAsync(identifier: string): Promise<boolean> {
  const full = fullModule();
  if (full) return await full.deleteNotificationCategoryAsync(identifier);
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/deleteNotificationCategoryAsync") as {
        deleteNotificationCategoryAsync: typeof NotificationsApi.deleteNotificationCategoryAsync;
      }
  );
  try {
    if (mod?.deleteNotificationCategoryAsync) return await mod.deleteNotificationCategoryAsync(identifier);
  } catch {}
  return false;
}

export async function scheduleNotificationAsync(
  request: NotificationsApi.NotificationRequestInput
): Promise<string> {
  const full = fullModule();
  if (full) return await full.scheduleNotificationAsync(request);
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/scheduleNotificationAsync") as {
        scheduleNotificationAsync: typeof NotificationsApi.scheduleNotificationAsync;
      }
  );
  if (mod?.scheduleNotificationAsync) {
    return await mod.scheduleNotificationAsync(request);
  }
  throw new Error("Local notification scheduling is unavailable in this environment.");
}

export async function cancelScheduledNotificationAsync(identifier: string): Promise<void> {
  const full = fullModule();
  if (full) {
    await full.cancelScheduledNotificationAsync(identifier);
    return;
  }
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/cancelScheduledNotificationAsync") as {
        cancelScheduledNotificationAsync: typeof NotificationsApi.cancelScheduledNotificationAsync;
      }
  );
  try {
    await mod?.cancelScheduledNotificationAsync(identifier);
  } catch {}
}

export async function cancelAllScheduledNotificationsAsync(): Promise<void> {
  const full = fullModule();
  if (full) {
    await full.cancelAllScheduledNotificationsAsync();
    return;
  }
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/cancelAllScheduledNotificationsAsync") as {
        cancelAllScheduledNotificationsAsync: typeof NotificationsApi.cancelAllScheduledNotificationsAsync;
      }
  );
  try {
    await mod?.cancelAllScheduledNotificationsAsync();
  } catch {}
}

export async function getAllScheduledNotificationsAsync(): Promise<NotificationsApi.NotificationRequest[]> {
  const full = fullModule();
  if (full) return await full.getAllScheduledNotificationsAsync();
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/getAllScheduledNotificationsAsync") as {
        getAllScheduledNotificationsAsync: typeof NotificationsApi.getAllScheduledNotificationsAsync;
      }
  );
  try {
    if (mod?.getAllScheduledNotificationsAsync) return await mod.getAllScheduledNotificationsAsync();
  } catch {}
  return [];
}

export async function dismissNotificationAsync(identifier: string): Promise<void> {
  const full = fullModule();
  if (full) {
    await full.dismissNotificationAsync(identifier);
    return;
  }
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/dismissNotificationAsync") as {
        dismissNotificationAsync: typeof NotificationsApi.dismissNotificationAsync;
      }
  );
  try {
    await mod?.dismissNotificationAsync(identifier);
  } catch {}
}

export async function dismissAllNotificationsAsync(): Promise<void> {
  const full = fullModule();
  if (full) {
    await full.dismissAllNotificationsAsync();
    return;
  }
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/dismissAllNotificationsAsync") as {
        dismissAllNotificationsAsync: typeof NotificationsApi.dismissAllNotificationsAsync;
      }
  );
  try {
    await mod?.dismissAllNotificationsAsync();
  } catch {}
}

export async function getPresentedNotificationsAsync(): Promise<NotificationsApi.Notification[]> {
  const full = fullModule();
  if (full) return await full.getPresentedNotificationsAsync();
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/getPresentedNotificationsAsync") as {
        getPresentedNotificationsAsync: typeof NotificationsApi.getPresentedNotificationsAsync;
      }
  );
  try {
    if (mod?.getPresentedNotificationsAsync) return await mod.getPresentedNotificationsAsync();
  } catch {}
  return [];
}

export async function getBadgeCountAsync(): Promise<number> {
  const full = fullModule();
  if (full) return await full.getBadgeCountAsync();
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/getBadgeCountAsync") as {
        getBadgeCountAsync: typeof NotificationsApi.getBadgeCountAsync;
      }
  );
  try {
    if (mod?.getBadgeCountAsync) return await mod.getBadgeCountAsync();
  } catch {}
  return 0;
}

export async function setBadgeCountAsync(
  badgeCount: number,
  options?: Parameters<typeof NotificationsApi.setBadgeCountAsync>[1]
): Promise<boolean> {
  const full = fullModule();
  if (full) return await full.setBadgeCountAsync(badgeCount, options);
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/setBadgeCountAsync") as {
        setBadgeCountAsync: typeof NotificationsApi.setBadgeCountAsync;
      }
  );
  try {
    if (mod?.setBadgeCountAsync) return await mod.setBadgeCountAsync(badgeCount, options);
  } catch {}
  return false;
}

export function addNotificationReceivedListener(
  listener: (event: NotificationsApi.Notification) => void
): EventSubscription {
  const full = fullModule();
  if (full) return full.addNotificationReceivedListener(listener);
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/NotificationsEmitter") as {
        addNotificationReceivedListener: typeof NotificationsApi.addNotificationReceivedListener;
      }
  );
  try {
    if (mod?.addNotificationReceivedListener) return mod.addNotificationReceivedListener(listener);
  } catch {}
  return NOOP_SUBSCRIPTION;
}

export function addNotificationResponseReceivedListener(
  listener: (event: NotificationsApi.NotificationResponse) => void
): EventSubscription {
  const full = fullModule();
  if (full) return full.addNotificationResponseReceivedListener(listener);
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/NotificationsEmitter") as {
        addNotificationResponseReceivedListener: typeof NotificationsApi.addNotificationResponseReceivedListener;
      }
  );
  try {
    if (mod?.addNotificationResponseReceivedListener) {
      return mod.addNotificationResponseReceivedListener(listener);
    }
  } catch {}
  return NOOP_SUBSCRIPTION;
}

export async function getLastNotificationResponseAsync(): Promise<NotificationsApi.NotificationResponse | null> {
  const full = fullModule();
  if (full) return await full.getLastNotificationResponseAsync();
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/NotificationsEmitter") as {
        getLastNotificationResponseAsync: typeof NotificationsApi.getLastNotificationResponseAsync;
      }
  );
  try {
    if (mod?.getLastNotificationResponseAsync) return await mod.getLastNotificationResponseAsync();
  } catch {}
  return null;
}

export async function clearLastNotificationResponseAsync(): Promise<void> {
  const full = fullModule();
  if (full) {
    await full.clearLastNotificationResponseAsync();
    return;
  }
  const mod = safeLoad(
    () =>
      require("../node_modules/expo-notifications/build/NotificationsEmitter") as {
        clearLastNotificationResponseAsync: typeof NotificationsApi.clearLastNotificationResponseAsync;
      }
  );
  try {
    await mod?.clearLastNotificationResponseAsync();
  } catch {}
}

export function useLastNotificationResponse(): NotificationsApi.NotificationResponse | null | undefined {
  const full = fullModule();
  if (full) return full.useLastNotificationResponse();
  return null;
}

/* Headless notification-action dispatcher registration. This shim is what
   `require("expo-notifications")` resolves to (babel alias), so without
   these exports the dispatcher threw synchronously and never registered —
   Android write pills (opensAppToForeground:false) were dropped killed. */
export async function registerTaskAsync(taskName: string): Promise<void> {
  const full = fullModule() as (typeof NotificationsApi & {
    registerTaskAsync?: (name: string) => Promise<void>;
  }) | null;
  if (typeof full?.registerTaskAsync === "function") {
    await full.registerTaskAsync(taskName);
  }
}

export async function unregisterTaskAsync(taskName: string): Promise<void> {
  const full = fullModule() as (typeof NotificationsApi & {
    unregisterTaskAsync?: (name: string) => Promise<void>;
  }) | null;
  if (typeof full?.unregisterTaskAsync === "function") {
    await full.unregisterTaskAsync(taskName);
  }
}
