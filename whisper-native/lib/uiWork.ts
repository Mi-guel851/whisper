import { scheduleIdleTask, type IdleTaskHandle } from "./idleTask";
export type { IdleTaskHandle } from "./idleTask";

// Only nonurgent screen work uses this queue. Calls, message delivery, auth and
// push presentation never wait for a navigation animation.
const holds = new Map<string, ReturnType<typeof setTimeout> | null>();
const jobs = new Map<number, () => unknown>();
let nextId = 0;
let idle: IdleTaskHandle | null = null;
function pump() {
  if (holds.size || idle || !jobs.size) return;
  idle = scheduleIdleTask(() => {
    idle = null;
    if (holds.size) return;
    const entry = jobs.entries().next().value;
    if (!entry) return;
    jobs.delete(entry[0]);
    // Nonurgent work must not turn a failed prefetch/thenable into a fatal
    // callback. Delivery/auth/call operations never use this queue.
    try {
      const result = entry[1]();
      if (result && typeof (result as PromiseLike<unknown>).then === "function") {
        void Promise.resolve(result).catch(() => console.warn("[ui-work] Deferred task failed."));
      }
    } catch { console.warn("[ui-work] Deferred task failed."); }
    finally { pump(); }
  });
}
export function pauseUiWork(owner: string, watchdogMs = 2000) {
  const old = holds.get(owner); if (old) clearTimeout(old);
  idle?.cancel(); idle = null;
  // Native cancellation/unmount must not strand work if an end event is lost.
  holds.set(owner, watchdogMs > 0 ? setTimeout(() => resumeUiWork(owner), watchdogMs) : null);
}
export function resumeUiWork(owner: string) {
  const timer = holds.get(owner); if (timer) clearTimeout(timer);
  holds.delete(owner); pump();
}
export const isUiWorkPaused = () => holds.size > 0;
export function scheduleUiWork(task: () => unknown): IdleTaskHandle {
  const id = ++nextId; jobs.set(id, task); pump();
  return { cancel() { jobs.delete(id); if (!jobs.size) { idle?.cancel(); idle = null; } } };
}

export function setUiWorkAppState(state: string) {
  if (state === "active") resumeUiWork("app-background");
  else pauseUiWork("app-background", 0);
}

// Stable listeners shared by native-stack routes, including interactive pops.
export const screenWorkListeners = {
  transitionStart: (event: { target?: string }) => pauseUiWork(`route:${event.target ?? "root"}`),
  transitionEnd: (event: { target?: string }) => resumeUiWork(`route:${event.target ?? "root"}`),
  gestureCancel: (event: { target?: string }) => resumeUiWork(`route:${event.target ?? "root"}`),
};
