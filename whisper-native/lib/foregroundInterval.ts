/**
 * FOREGROUND-ONLY INTERVALS — the battery rule, in one place.
 *
 * THE PROBLEM
 * -----------
 * The app polls. Ban status every 60s, announcements periodically, presence,
 * call receipt state, feed impressions, Paystack reconciliation. Each of those
 * used a bare `setInterval`, and a bare `setInterval` **keeps firing while the
 * app is in the background** — the JS runtime is still alive behind the app
 * switcher, so every interval continues to wake the CPU, send requests and burn
 * radio time for a UI nobody is looking at. On a mid-range phone that is the
 * single most visible battery difference between this app and a chat app that
 * pushes instead of polls.
 *
 * Some call sites guarded this themselves with an `AppState` listener; `bans.ts`
 * had no guard at all. Guarding per-call-site means the next interval someone
 * adds will forget. So the guard IS the API here: `useForegroundInterval` is the
 * only sanctioned way to run a repeating task, and it cannot be started while
 * the app is backgrounded.
 *
 * WHAT IT DOES
 * ------------
 * - Runs the first tick immediately (callers expect an eager first read).
 * - Re-arms only while `AppState` is `active`.
 * - Refreshes once on the transition back to `active`, because the world moved
 *   while we were away — one catch-up read, not a burst of missed ticks.
 * - Ignores the short `inactive` blip iOS uses during app-switcher gestures, so
 *   a swipe that is cancelled does not trigger a re-read.
 *
 * WHAT IT IS NOT
 * --------------
 * It is not a scheduler and it does not survive process death. For work that
 * must happen while the app is closed, the answer is a push notification or an
 * `expo-task-manager` job, never a JS timer.
 */
import { useEffect, useRef } from "react";
import { AppState, type AppStateStatus } from "react-native";

/** Callers that need a specific cadence for tests can import this. */
export const FOREGROUND_POLL_MIN_MS = 5_000;

/**
 * The effective interval for a requested cadence. Polls are clamped to the
 * 5s floor; a caller that is a visible UI clock rather than a poll (the
 * in-call timer, which must tick every second) passes `minIntervalMs` to
 * opt out explicitly. Before this, the clamp silently floored the call
 * sheet's 1s timer to 5s, so the elapsed time advanced in 5-second steps.
 */
export function foregroundIntervalMs(intervalMs: number, minIntervalMs: number = FOREGROUND_POLL_MIN_MS): number {
  return Math.max(minIntervalMs, intervalMs);
}

type Options = {
  /** Skip the immediate first run (rare: when the caller already loaded). */
  immediate?: boolean;
  /** Pause entirely without unmounting (e.g. a signed-out account). */
  enabled?: boolean;
  /** Opt out of the 5s poll floor (visible UI clocks only, never polls). */
  minIntervalMs?: number;
};

/**
 * The same rule for code that is NOT a hook — services, singletons, providers
 * that own their own lifecycle (`presence`, `announcements`, `paystack`).
 *
 * Returns a disarm function; call it from the owner's teardown. This is
 * deliberately not a hook so a service class can use it without faking a
 * component, and deliberately returns a disposer so nothing can forget to
 * unregister the `AppState` listener.
 */
export function armForegroundInterval(
  task: () => void | Promise<void>,
  intervalMs: number,
  options?: { minIntervalMs?: number }
): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;

  const run = () => {
    if (disposed) return;
    try {
      const result = task();
      if (result && typeof (result as Promise<void>).catch === "function") {
        (result as Promise<void>).catch(() => {});
      }
    } catch {
      /* Background refresh failures are retried on the next tick. */
    }
  };

  const arm = () => {
    if (disposed || timer) return;
    timer = setInterval(run, foregroundIntervalMs(intervalMs, options?.minIntervalMs));
  };

  const disarmTimer = () => {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  };

  if (AppState.currentState === "active") arm();
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") {
      const wasDisarmed = timer === null;
      arm();
      if (wasDisarmed) run();
    } else if (state === "background") {
      disarmTimer();
    }
  });

  return () => {
    disposed = true;
    disarmTimer();
    subscription.remove();
  };
}

/**
 * Run `task` every `intervalMs` while the app is in the foreground.
 *
 * `task` may return a promise; a rejection is swallowed because every caller is
 * a background refresh that will simply try again on the next tick, and an
 * unhandled rejection inside an interval is an app-wide crash in Hermes.
 */
export function useForegroundInterval(
  task: () => void | Promise<void>,
  intervalMs: number,
  { immediate = true, enabled = true, minIntervalMs }: Options = {}
): void {
  /* The latest task, so a changing closure does not restart the timer. Callers
     routinely pass an inline arrow; re-arming on every render would defeat the
     point of an interval. */
  const latest = useRef(task);
  latest.current = task;

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    let disposed = false;

    const run = () => {
      if (disposed) return;
      try {
        const result = latest.current();
        if (result && typeof (result as Promise<void>).catch === "function") {
          (result as Promise<void>).catch(() => {});
        }
      } catch {
        /* A background refresh failing is not an error worth escalating. */
      }
    };

    const arm = () => {
      if (disposed || timer) return;
      timer = setInterval(run, foregroundIntervalMs(intervalMs, minIntervalMs));
    };

    const disarm = () => {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
    };

    const apply = (state: AppStateStatus) => {
      if (state === "active") {
        /* One catch-up read on return, then resume the cadence. */
        const wasDisarmed = timer === null;
        arm();
        if (wasDisarmed) run();
      } else if (state === "background") {
        /* `inactive` is deliberately NOT handled: on iOS it is a transient
           state during a gesture, and tearing down on it would make a cancelled
           app-switcher swipe re-read everything. */
        disarm();
      }
    };

    if (immediate) run();
    if (AppState.currentState === "active") arm();
    const subscription = AppState.addEventListener("change", apply);

    return () => {
      disposed = true;
      disarm();
      subscription.remove();
    };
  }, [enabled, immediate, intervalMs, minIntervalMs]);
}
