/**
 * Runs work when the JavaScript event loop has an idle slot — the replacement for
 * `InteractionManager.runAfterInteractions`, which React Native has
 * deprecated ("InteractionManager has been deprecated … use
 * 'requestIdleCallback' instead").
 *
 * The handle keeps InteractionManager's one useful shape — a cancellable
 * task — so an effect cleanup can still stand the work down when the
 * screen unmounts before the idle slot arrives. A 1s timeout bounds the
 * wait: idle callbacks are a scheduling hint, not a promise, and deferred
 * work like a route prefetch should land promptly on a busy thread
 * rather than whenever the thread happens to empty. Where the host has
 * no `requestIdleCallback` at all, a zero timer yields until after the current turn. Native transition
 * completion is a separate concern; lib/uiWork.ts supplies that gate.
 */
export type IdleTaskHandle = { cancel: () => void };

type IdleGlobals = {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

export function scheduleIdleTask(task: () => void): IdleTaskHandle {
  const globals = globalThis as IdleGlobals;
  if (typeof globals.requestIdleCallback === "function") {
    const handle = globals.requestIdleCallback(() => task(), { timeout: 1_000 });
    return {
      cancel: () => {
        globals.cancelIdleCallback?.(handle);
      },
    };
  }
  const timer = setTimeout(task, 0);
  return { cancel: () => clearTimeout(timer) };
}

