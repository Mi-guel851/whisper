/**
 * Foreground-resume coordination (phase 4 structural).
 *
 * Waking the app used to fire every catch-up in the same JS turn: the
 * local-first sync, the inbox channel repair (whose `ready` reloads the
 * inbox and the open conversation), badge refreshes, presence re-track,
 * session refresh, outbox/intent flushes — and a reconnect landing in the
 * same second fired most of them a second time. Each is individually
 * cheap and individually necessary; together they are the resume jank
 * and a burst of duplicate reads.
 *
 * Catch-up work registers here by key. `runResume` executes the
 * registered tasks staggered (one per slot, so the first frame and the
 * urgent flushes — outbox, intents, receipts, which stay on their own
 * immediate listeners — are never queued behind a sync), skips a task
 * that ran inside its minimum interval, and coalesces a foreground +
 * reconnect burst into one pass. A task that registers while a pass is
 * pending joins that pass instead of starting its own.
 *
 * Pure apart from timers, so Node tests can drive it with a fake clock.
 */

export type ResumeTaskOptions = {
  /** Skip if the task last ran more recently than this. Routine
   *  foreground catch-ups pass a window; evidence-driven work (a push, a
   *  reconnect after a real outage) should register without one and rely
   *  on burst coalescing only. */
  minIntervalMs?: number;
};

type Task = {
  run: (reason: string) => void;
  minIntervalMs: number;
  lastRunAt: number;
};

const tasks = new Map<string, Task>();
let passTimer: ReturnType<typeof setTimeout> | null = null;
let passReason = "foreground";
let lastPassAt = 0;
let reconnectQueued = false;

/** One catch-up per slot: the stagger is what keeps resume work off the
 *  first painted frame without delaying any single task meaningfully. */
const SLOT_MS = 250;
/** Foreground and reconnect routinely land within a second of each
 *  other; the second signal adds no information the first pass lacks. */
const BURST_COALESCE_MS = 1_500;

export function registerResumeTask(
  key: string,
  run: (reason: string) => void,
  options: ResumeTaskOptions = {}
): () => void {
  const task: Task = { run, minIntervalMs: options.minIntervalMs ?? 0, lastRunAt: 0 };
  tasks.set(key, task);
  return () => {
    if (tasks.get(key) === task) tasks.delete(key);
  };
}

export function runResume(reason: string): void {
  const now = Date.now();
  if (passTimer) {
    /* A pass is already scheduled: a foreground signal joins it. A
       reconnect is stronger evidence than a foreground (tasks throttle
       routine foreground work but not reconnect work), so it queues its
       own pass behind this one instead of being absorbed by it. */
    if (reason === "reconnect" && passReason !== "reconnect") reconnectQueued = true;
    return;
  }
  if (now - lastPassAt < BURST_COALESCE_MS && reason !== "reconnect") return;
  passReason = reason;
  lastPassAt = now;
  const queue = [...tasks.values()];
  let index = 0;
  const step = () => {
    passTimer = null;
    while (index < queue.length) {
      const task = queue[index++];
      if (task.minIntervalMs && Date.now() - task.lastRunAt < task.minIntervalMs) continue;
      task.lastRunAt = Date.now();
      try {
        task.run(passReason);
      } catch {
        console.warn("[resume] catch-up task failed");
      }
      if (index < queue.length) {
        passTimer = setTimeout(step, SLOT_MS);
        return;
      }
    }
    if (reconnectQueued) {
      reconnectQueued = false;
      lastPassAt = 0;
      runResume("reconnect");
    }
  };
  /* First slot is deferred a frame-ish beat: resume listeners that paint
     (presence dots, typing state) and the urgent flushes go first. */
  passTimer = setTimeout(step, SLOT_MS);
}

/** Registered task keys, for guard tests and diagnostics. */
export function resumeTaskKeys(): string[] {
  return [...tasks.keys()];
}
