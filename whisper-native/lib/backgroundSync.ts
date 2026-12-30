/**
 * Opportunistic OS background synchronization (Android WorkManager-backed).
 *
 * The primary sync path is foreground/reconnect driven (`startPrivateSync`
 * in LocalFirstRuntime): immediate while the app is active, which is when
 * the user actually feels it. This module additionally registers an OS
 * periodic task so pending outbox messages and missed realtime events can
 * reconcile while Whisper is backgrounded, whenever Android grants the run.
 *
 * Honesty constraints baked in:
 *  - `expo-background-task` / `expo-task-manager` are loaded lazily and
 *    every failure is swallowed. A binary built before this module existed
 *    (OTA-delivered JS onto an older APK) simply never registers — the
 *    foreground path is unaffected.
 *  - Nothing here assumes the OS will run on time, or at all; all local
 *    state is already durable, so a skipped run costs freshness, not data.
 *  - No polling is added anywhere else; the OS interval is the floor.
 */

const TASK_NAME = "whisper-private-sync";

type BackgroundTaskModule = {
  registerTaskAsync: (taskName: string, options?: { minimumInterval?: number }) => Promise<void>;
  BackgroundTaskResult: { Success: unknown; Failed: unknown };
};
type TaskManagerModule = {
  defineTask: (taskName: string, executor: () => Promise<unknown>) => void;
  getStatusAsync?: () => Promise<unknown>;
};

let backgroundTask: BackgroundTaskModule | null = null;
let taskManager: TaskManagerModule | null = null;
let registered = false;

try {
  const loadedTaskManager = require("expo-task-manager") as TaskManagerModule;
  const loadedBackgroundTask = require("expo-background-task") as BackgroundTaskModule;
  loadedTaskManager.defineTask(TASK_NAME, async (): Promise<unknown> => {
    try {
      /* A headless run starts cold: restore the account from the securely
         stored session, run one bounded sync cycle, then release it. */
      const { readStoredSession } = require("./sessionRestore") as typeof import("./sessionRestore");
      const stored = await readStoredSession().catch(() => null);
      const userId = stored?.user?.id;
      if (!userId) return loadedBackgroundTask.BackgroundTaskResult.Success;
      const { setLocalAccount } = require("./localFirst/account") as typeof import("./localFirst/account");
      const { startPrivateSync, syncPrivateData } = require("./localFirst/sync") as typeof import("./localFirst/sync");
      const { flushOutbox, loadOutbox, registerOutboxSender, setOutboxAccount } =
        require("./outbox") as typeof import("./outbox");
      const { sendQueuedEntry } = require("./localFirst/sender") as typeof import("./localFirst/sender");
      setLocalAccount(userId);
      setOutboxAccount(userId);
      /* The queued messages are the point of waking up: flush them with a
         background-allowed sender (the root/conversation senders refuse to
         run while backgrounded), then reconcile. The sender is unregistered
         in `finally` so it never outlives this run or shadows the
         foreground sender afterwards. Awaiting the flush (not just kicking
         it) keeps the OS run alive until the sends settle. */
      const sender = async (entry: Parameters<typeof sendQueuedEntry>[0]) => {
        const result = await sendQueuedEntry(entry);
        return result.ok
          ? { ok: true as const, messageId: result.message.id }
          : { ok: false as const, error: result.error, retryable: result.retryable };
      };
      const unregister = registerOutboxSender(sender, { allowBackground: true });
      try {
        await loadOutbox().catch(() => {});
        await flushOutbox(sender).catch(() => {});
        const stop = startPrivateSync(userId);
        try {
          await syncPrivateData(userId, "background");
        } finally {
          stop();
        }
      } finally {
        unregister();
      }
      return loadedBackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return loadedBackgroundTask.BackgroundTaskResult.Failed;
    }
  });
  taskManager = loadedTaskManager;
  backgroundTask = loadedBackgroundTask;
} catch {
  /* No native background-task support in this binary: foreground and
     reconnect sync remain the (fully functional) primary path. */
  taskManager = null;
  backgroundTask = null;
}

/** Registers the periodic task once per process; a no-op without support. */
export async function registerBackgroundSync(): Promise<boolean> {
  if (!backgroundTask || !taskManager || registered) return registered;
  try {
    if (taskManager.getStatusAsync) await taskManager.getStatusAsync();
    await backgroundTask.registerTaskAsync(TASK_NAME, { minimumInterval: 15 * 60 });
    registered = true;
    return true;
  } catch {
    return false;
  }
}

export function isBackgroundSyncAvailable(): boolean {
  return backgroundTask !== null && taskManager !== null;
}
